// arcade_server.cpp - WinSock around http_proto.hpp. One thread, non-blocking sockets, WSAPoll.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>

#include "arcade_server.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <deque>
#include <fstream>
#include <initializer_list>
#include <map>
#include <mutex>
#include <optional>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>

#include "http_proto.hpp"

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "bcrypt.lib")

namespace house {

namespace fs = std::filesystem;

namespace {

using Bytes = std::vector<std::uint8_t>;
using Shared = std::shared_ptr<const Bytes>;

constexpr double kHeaderWait = 10.0, kKeepAliveIdle = 15.0, kLinger = 1.0;
constexpr std::size_t kCacheFileLimit = std::size_t{2} << 20, kCacheTotalLimit = std::size_t{32} << 20;
constexpr std::size_t kMaxConnections = 128;
constexpr int kTvAudioBacklog = 8;

double now_seconds() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

void close_socket(SOCKET& socket) {
    if (socket != INVALID_SOCKET) closesocket(socket);
    socket = INVALID_SOCKET;
}

bool make_non_blocking(SOCKET socket) {
    u_long on = 1;
    return ioctlsocket(socket, static_cast<long>(FIONBIO), &on) == 0;
}

sockaddr_in loopback_address(std::uint16_t port) {
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(port);
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    return address;
}

std::uint16_t bound_port(SOCKET socket) {
    sockaddr_in address{};
    socklen_t size = sizeof address;
    if (getsockname(socket, reinterpret_cast<sockaddr*>(&address), &size) != 0) return 0;
    return ntohs(address.sin_port);
}

fs::path from_utf8(std::string_view text) { return fs::path(std::u8string(text.begin(), text.end())); }
std::string to_utf8(const fs::path& path) {
    const std::u8string text = path.u8string();
    return std::string(text.begin(), text.end());
}

Shared share(Bytes bytes) { return std::make_shared<const Bytes>(std::move(bytes)); }
Shared share(std::string_view text) { return share(Bytes(text.begin(), text.end())); }

enum class Kind { plain, video, audio };
struct Chunk {
    Shared data;
    std::size_t at = 0;
    Kind kind = Kind::plain;
};

struct Connection {
    enum class Phase {
        reading,            // waiting for (the rest of) a request
        replying,           // sending; the next request waits in `in`
        websocket,          // the Shared TV
        lingering,          // everything sent and our side closed: let the peer finish reading
    };
    SOCKET socket = INVALID_SOCKET;
    Phase phase = Phase::reading;
    std::string in;
    std::deque<Chunk> out;
    bool close_after = false;
    double deadline = 0;                                  // 0: none

    Connection() = default;
    ~Connection() { close_socket(socket); }
    Connection(const Connection&) = delete;
    Connection& operator=(const Connection&) = delete;
};

struct Asset {
    fs::path file;
    fs::file_time_type modified;
    std::uintmax_t size = 0;
    std::string_view type;
    Shared data;                                          // null after a HEAD
};

}  // namespace

std::string make_tv_token() {
    std::array<UCHAR, 32> bytes{};
    if (BCryptGenRandom(nullptr, bytes.data(), static_cast<ULONG>(bytes.size()), BCRYPT_USE_SYSTEM_PREFERRED_RNG) < 0) return {};
    std::string out;
    for (const UCHAR b : bytes) {
        out.push_back("0123456789abcdef"[b >> 4]);
        out.push_back("0123456789abcdef"[b & 15]);
    }
    return out;
}

struct ArcadeServer::Impl {
    fs::path root;
    std::string token = make_tv_token();
    std::string error;
    std::uint16_t port = 0;
    bool winsock = false;
    SOCKET listener = INVALID_SOCKET;
    SOCKET bell = INVALID_SOCKET;                         // a UDP socket connected to itself: wakes WSAPoll
    std::thread thread;
    std::atomic<bool> stopping{false};

    // Between the callers and the thread.
    std::atomic<bool> tv_open{false}, video_busy{false};
    std::atomic<int> audio_waiting{0};
    std::mutex inbox_mutex;
    std::vector<Chunk> inbox;
    bool inbox_close = false;

    // The thread's own.
    std::vector<std::unique_ptr<Connection>> connections;
    Connection* tv = nullptr;
    std::map<std::string, Asset, std::less<>> cache;
    std::size_t cache_bytes = 0;

    explicit Impl(const fs::path& folder) {
        std::error_code failed;
        root = fs::canonical(folder, failed);
        if (failed) root.clear();
    }

    // MARK: files

    /// True when a resolved path lies below the root, compared folder by folder.
    [[nodiscard]] bool inside_root(const fs::path& file) const {
        auto part = file.begin();
        for (const fs::path& wanted : root) {
            if (part == file.end() || *part != wanted) return false;
            ++part;
        }
        return part != file.end();
    }

    /// The file behind /arcade/<relative>: from memory when unchanged, else resolved, checked and read.
    std::optional<Asset> asset(const std::string& relative, bool head_only) {
        std::error_code failed;
        if (const auto hit = cache.find(relative); hit != cache.end()) {
            const auto modified = fs::last_write_time(hit->second.file, failed);
            const auto size = failed ? 0 : fs::file_size(hit->second.file, failed);
            if (!failed && modified == hit->second.modified && size == hit->second.size) return hit->second;
            cache_bytes -= hit->second.data->size();
            cache.erase(hit);
            failed.clear();
        }
        Asset out;
        // Links and junctions are followed first: what counts is where the file really is.
        out.file = fs::canonical(root / from_utf8(relative), failed);
        if (failed || !inside_root(out.file) || !fs::is_regular_file(out.file, failed) || failed) return std::nullopt;
        out.type = mime_type(to_utf8(out.file.filename()));
        out.size = fs::file_size(out.file, failed);
        if (failed || out.type.empty()) return std::nullopt;
        out.modified = fs::last_write_time(out.file, failed);
        if (failed) return std::nullopt;
        if (head_only) return out;

        std::ifstream stream(out.file, std::ios::binary);
        Bytes bytes(static_cast<std::size_t>(out.size));
        if (!stream || (!bytes.empty() && !stream.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size())))) return std::nullopt;
        out.data = share(std::move(bytes));
        const bool text = std::any_of(kCached.begin(), kCached.end(), [&](std::string_view type) { return out.type == mime_type(type); });
        if (text && out.data->size() <= kCacheFileLimit) {
            if (cache_bytes + out.data->size() > kCacheTotalLimit) { cache.clear(); cache_bytes = 0; }
            cache_bytes += out.data->size();
            cache.insert_or_assign(relative, out);
        }
        return out;
    }
    static constexpr std::array<std::string_view, 5> kCached{"x.html", "x.js", "x.css", "x.json", "x.svg"};

    /// Reads the page and everything its tags name before the window asks for them.
    void prewarm() {
        for (const char* name : {"house-part1.js", "house-part2.js", "house-bundle.css"}) asset(name, false);
        const auto page = asset("index.html", false);
        if (!page) return;
        const std::string html(page->data->begin(), page->data->end());
        for (const std::string_view mark : {std::string_view("src=\""), std::string_view("href=\"")}) {
            for (std::size_t at = html.find(mark); at != std::string::npos && !stopping; at = html.find(mark, at)) {
                at += mark.size();
                const std::size_t end = html.find('"', at);
                if (end == std::string::npos) break;
                const std::string name = html.substr(at, end - at);
                const std::string_view type = mime_type(name);
                if ((type.starts_with("text/javascript") || type.starts_with("text/css")) && is_safe_relative_path(name)) asset(name, false);
            }
        }
    }

    // MARK: sockets

    bool open(std::uint16_t preferred) {
        if (root.empty()) { error = "找不到 arcade 文件夹"; return false; }
        if (token.empty()) { error = "系统随机数不可用"; return false; }
        WSADATA data{};
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0) { error = "WinSock 无法启动"; return false; }
        winsock = true;
        if (!(preferred != 0 && listen_on(preferred)) && !listen_on(0)) {
            error = "无法在 127.0.0.1 上监听（错误 " + std::to_string(WSAGetLastError()) + "）";
            return false;
        }
        bell = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        const sockaddr_in any = loopback_address(0);
        if (bell == INVALID_SOCKET || bind(bell, reinterpret_cast<const sockaddr*>(&any), sizeof any) != 0) { error = "本地唤醒通道无法建立"; return false; }
        const sockaddr_in self = loopback_address(bound_port(bell));
        if (connect(bell, reinterpret_cast<const sockaddr*>(&self), sizeof self) != 0 || !make_non_blocking(bell)) { error = "本地唤醒通道无法建立"; return false; }
        return true;
    }

    bool listen_on(std::uint16_t wanted) {
        listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (listener == INVALID_SOCKET) return false;
        // Nobody else may bind the same port and answer in our name.
        const BOOL exclusive = TRUE;
        setsockopt(listener, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, reinterpret_cast<const char*>(&exclusive), sizeof exclusive);
        const sockaddr_in address = loopback_address(wanted);
        if (bind(listener, reinterpret_cast<const sockaddr*>(&address), sizeof address) == 0 && listen(listener, SOMAXCONN) == 0
            && make_non_blocking(listener)) {
            port = bound_port(listener);
            if (port != 0) return true;
        }
        const int why = WSAGetLastError();
        close_socket(listener);
        WSASetLastError(why);
        return false;
    }

    void ring() {
        const char one = 1;
        send(bell, &one, 1, 0);
    }

    void run() {
        prewarm();
        std::vector<WSAPOLLFD> waits;
        std::vector<char> buffer(65536);
        while (!stopping) {
            waits.clear();
            const auto watch = [&waits](SOCKET socket, short events) {
                WSAPOLLFD item{};
                item.fd = socket;
                item.events = events;
                waits.push_back(item);
            };
            watch(bell, POLLRDNORM);
            watch(listener, POLLRDNORM);
            double next = 0;
            for (const auto& c : connections) {
                short events = 0;
                if (c->phase != Connection::Phase::replying) events = static_cast<short>(events | POLLRDNORM);
                if (!c->out.empty()) events = static_cast<short>(events | POLLWRNORM);
                watch(c->socket, events);
                if (c->deadline > 0 && (next == 0 || c->deadline < next)) next = c->deadline;
            }
            const double wait = next == 0 ? 60.0 : std::clamp<double>(next - now_seconds(), 0.0, 60.0);
            if (WSAPoll(waits.data(), static_cast<ULONG>(waits.size()), static_cast<INT>(wait * 1000) + 1) == SOCKET_ERROR) {
                std::this_thread::sleep_for(std::chrono::milliseconds(20));
                continue;
            }
            if (stopping) break;
            if (waits[0].revents != 0) { while (recv(bell, buffer.data(), static_cast<int>(buffer.size()), 0) > 0) {} }
            take_inbox();
            // Only the connections that were polled; accept() may add more below.
            const std::size_t polled = waits.size() - 2;
            for (std::size_t i = 0; i < polled; ++i) {
                Connection& c = *connections[i];
                const short seen = waits[i + 2].revents;
                bool alive = (seen & POLLNVAL) == 0;
                if (alive && (seen & (POLLRDNORM | POLLHUP | POLLERR)) != 0) alive = receive(c, buffer);
                if (alive && !c.out.empty()) alive = flush(c);
                if (alive && c.deadline > 0 && now_seconds() >= c.deadline) alive = false;
                if (!alive) drop(c);
            }
            if (waits[1].revents != 0) accept_all();
            std::erase_if(connections, [](const std::unique_ptr<Connection>& c) { return c->socket == INVALID_SOCKET; });
        }
        if (tv != nullptr) close_tv(1001);                 // one last try; the sockets close right after
        for (const auto& c : connections) { if (!c->out.empty()) flush(*c); }
        connections.clear();
        close_socket(listener);
    }

    void accept_all() {
        for (;;) {
            SOCKET socket = accept(listener, nullptr, nullptr);
            if (socket == INVALID_SOCKET) return;
            if (connections.size() >= kMaxConnections || !make_non_blocking(socket)) { close_socket(socket); continue; }
            const BOOL on = TRUE;
            setsockopt(socket, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&on), sizeof on);
            auto c = std::make_unique<Connection>();
            c->socket = socket;
            c->deadline = now_seconds() + kHeaderWait;
            connections.push_back(std::move(c));
        }
    }

    void drop(Connection& c) {
        if (&c == tv) forget_tv();
        close_socket(c.socket);
    }

    /// False: the connection is over.
    bool receive(Connection& c, std::vector<char>& buffer) {
        if (c.phase == Connection::Phase::replying) return true;       // an error shows when sending
        const int got = recv(c.socket, buffer.data(), static_cast<int>(buffer.size()), 0);
        if (got == 0) return false;
        if (got < 0) return WSAGetLastError() == WSAEWOULDBLOCK;
        if (c.phase == Connection::Phase::lingering) return true;
        c.in.append(buffer.data(), static_cast<std::size_t>(got));
        if (c.phase == Connection::Phase::websocket) read_tv(c);
        else serve(c);
        return true;
    }

    /// Sends what fits. False: the connection is over.
    bool flush(Connection& c) {
        while (!c.out.empty()) {
            Chunk& chunk = c.out.front();
            while (chunk.at < chunk.data->size()) {
                const std::size_t left = std::min<std::size_t>(chunk.data->size() - chunk.at, std::size_t{1} << 18U);
                const int sent = send(c.socket, reinterpret_cast<const char*>(chunk.data->data() + chunk.at), static_cast<int>(left), 0);
                if (sent < 0) return WSAGetLastError() == WSAEWOULDBLOCK;
                chunk.at += static_cast<std::size_t>(sent);
            }
            if (&c == tv && chunk.kind == Kind::video) video_busy = false;
            if (&c == tv && chunk.kind == Kind::audio) audio_waiting -= 1;
            c.out.pop_front();
        }
        if (c.close_after) {
            if (c.phase != Connection::Phase::lingering) {
                shutdown(c.socket, SD_SEND);
                c.phase = Connection::Phase::lingering;
                c.deadline = now_seconds() + kLinger;
            }
        } else if (c.phase == Connection::Phase::replying) {
            c.phase = Connection::Phase::reading;
            c.deadline = now_seconds() + kKeepAliveIdle;
            if (!c.in.empty()) serve(c);                   // a pipelined request; what it queues goes out next round
        }
        return true;
    }

    void push(Connection& c, Shared data, Kind kind = Kind::plain) {
        if (data && !data->empty()) c.out.push_back({std::move(data), 0, kind});
    }

    // MARK: requests

    void reply(Connection& c, int status, bool keep, std::string_view type = {}, std::uint64_t length = 0, Shared body = nullptr) {
        push(c, share(build_http_response_head(status, type, length, keep)));
        push(c, std::move(body));
        c.phase = Connection::Phase::replying;
        c.close_after = !keep;
        c.deadline = 0;                                    // a slow or paused reader is no error
    }

    void serve(Connection& c) {
        const std::size_t length = http_header_length(c.in);
        if (length == 0) {
            if (c.in.size() > kMaxHeaderBytes) reply(c, 431, false);
            return;
        }
        const HttpRequest request = parse_http_request(std::string_view(c.in).substr(0, length), port);
        c.in.erase(0, length);
        if (request.ok() && request.tv_stream) { open_tv(c, request); return; }
        if (!request.ok()) { reply(c, request.status, request.status == 404 && request.keep_alive); return; }
        const auto found = asset(request.path, request.head_only());
        if (!found) { reply(c, 404, request.keep_alive); return; }
        reply(c, 200, request.keep_alive, found->type, found->data ? found->data->size() : found->size, request.head_only() ? nullptr : found->data);
    }

    // MARK: the Shared TV

    void open_tv(Connection& c, const HttpRequest& request) {
        const TvUpgrade answer = check_tv_upgrade(request, port, token);
        if (answer.status != 101) { reply(c, answer.status, false); return; }
        if (tv != nullptr) close_tv(1001);                 // the newest guest page wins
        {
            const std::lock_guard guard(inbox_mutex);
            inbox.clear();
            inbox_close = false;
        }
        push(c, share(answer.response));
        c.phase = Connection::Phase::websocket;
        c.deadline = 0;
        tv = &c;
        video_busy = false;
        audio_waiting = 0;
        tv_open = true;
        if (!c.in.empty()) read_tv(c);
    }

    void forget_tv() {
        tv_open = false;
        tv = nullptr;
        const std::lock_guard guard(inbox_mutex);
        inbox.clear();
    }

    void close_tv(std::uint16_t code) { close_tv_with(build_ws_close_frame(code)); }
    void close_tv_with(Bytes frame) {
        Connection& c = *tv;
        forget_tv();
        // Whatever has not begun to go out is of no use any more; half a frame must be finished.
        while (c.out.size() > 1 || (!c.out.empty() && c.out.front().at == 0 && c.out.front().kind != Kind::plain)) c.out.pop_back();
        push(c, share(std::move(frame)));
        c.phase = Connection::Phase::replying;
        c.close_after = true;
        c.deadline = now_seconds() + kLinger;
    }

    void read_tv(Connection& c) {
        while (&c == tv) {
            const WsClientFrame frame = parse_ws_client_frame(reinterpret_cast<const std::uint8_t*>(c.in.data()), c.in.size());
            if (frame.state == WsClientFrame::State::incomplete) return;
            if (frame.state == WsClientFrame::State::invalid) { close_tv(frame.close_code); return; }
            c.in.erase(0, frame.consumed);
            if (frame.opcode == 0x8) {                     // echo the status code and finish the handshake
                close_tv_with(build_ws_server_frame(0x8, frame.payload.data(), std::min<std::size_t>(frame.payload.size(), 2)));
                return;
            }
            // A peer that pings without reading must not fill our memory.
            if (frame.opcode == 0x9 && c.out.size() < 64) push(c, share(build_ws_server_frame(0xA, frame.payload.data(), frame.payload.size())));
        }
    }

    void take_inbox() {
        std::vector<Chunk> chunks;
        bool close = false;
        {
            const std::lock_guard guard(inbox_mutex);
            chunks.swap(inbox);
            close = std::exchange(inbox_close, false);
        }
        if (tv == nullptr) return;
        for (Chunk& chunk : chunks) push(*tv, std::move(chunk.data), chunk.kind);
        if (close) close_tv(1000);
    }

    /// From any thread. The counters were raised by the caller; the socket thread lowers them.
    void deliver(Bytes frame, Kind kind) {
        {
            const std::lock_guard guard(inbox_mutex);
            if (!tv_open) return;
            inbox.push_back({share(std::move(frame)), 0, kind});
        }
        ring();
    }
};

ArcadeServer::ArcadeServer(const fs::path& arcade_root) : impl_(std::make_unique<Impl>(arcade_root)) {}
ArcadeServer::~ArcadeServer() { stop(); }

bool ArcadeServer::start(std::uint16_t preferred) {
    if (!impl_->open(preferred)) { stop(); return false; }
    impl_->thread = std::thread([impl = impl_.get()] { impl->run(); });
    return true;
}

void ArcadeServer::stop() {
    impl_->stopping = true;
    if (impl_->thread.joinable()) {
        impl_->ring();
        impl_->thread.join();
    }
    close_socket(impl_->listener);
    close_socket(impl_->bell);
    if (std::exchange(impl_->winsock, false)) WSACleanup();
}

std::uint16_t ArcadeServer::port() const noexcept { return impl_->port; }
const std::string& ArcadeServer::tv_token() const noexcept { return impl_->token; }
const std::string& ArcadeServer::error() const noexcept { return impl_->error; }

void ArcadeServer::send_tv_frame(const std::vector<std::uint8_t>& jpeg) {
    if (jpeg.empty() || !impl_->tv_open || impl_->video_busy.exchange(true)) return;
    impl_->deliver(build_tv_jpeg_frame(jpeg.data(), jpeg.size()), Kind::video);
}

void ArcadeServer::send_tv_audio(const std::vector<std::uint8_t>& pcm, std::uint32_t sample_rate) {
    if (pcm.empty() || !impl_->tv_open || impl_->audio_waiting >= kTvAudioBacklog) return;
    impl_->audio_waiting += 1;
    impl_->deliver(build_tv_pcm_frame(sample_rate, pcm.data(), pcm.size()), Kind::audio);
}

void ArcadeServer::close_tv_client() {
    {
        const std::lock_guard guard(impl_->inbox_mutex);
        impl_->inbox_close = true;
    }
    if (impl_->thread.joinable()) impl_->ring();
}

}  // namespace house
