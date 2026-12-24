// smtc_bridge.cpp - C++/WinRT on a thread of its own (MTA), always with a time limit: a music app that hangs must
// not take the bridge with it.
#include "smtc_bridge.hpp"

#include <objidl.h>
#include <propidl.h>
#include <shellapi.h>
#include <shobjidl.h>
#include <wincodec.h>

#include <wil/com.h>
#include <wil/resource.h>

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Media.Control.h>
#include <winrt/Windows.Storage.Streams.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <string_view>
#include <thread>
#include <utility>

#include "http_proto.hpp"
#include "wasapi_stage.hpp"

#pragma comment(lib, "windowsapp.lib")
#pragma comment(lib, "windowscodecs.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "uuid.lib")

namespace house {

namespace {

namespace media = winrt::Windows::Media::Control;
namespace streams = winrt::Windows::Storage::Streams;
using winrt::Windows::Foundation::AsyncStatus;
using Session = media::GlobalSystemMediaTransportControlsSession;
using SessionManager = media::GlobalSystemMediaTransportControlsSessionManager;
using PlaybackStatus = media::GlobalSystemMediaTransportControlsSessionPlaybackStatus;

template <typename T> using Com = wil::com_ptr_nothrow<T>;

/// The result of an asynchronous call, or hresult_error after three seconds. Only for this file's MTA thread.
template <typename Operation>
auto finish(const Operation& operation) {
    if (operation.wait_for(std::chrono::seconds(3)) == AsyncStatus::Started) {
        operation.Cancel();
        throw winrt::hresult_error(HRESULT_FROM_WIN32(ERROR_TIMEOUT));
    }
    return operation.GetResults();
}

// MARK: starting programs

bool shell_open(const std::wstring& target) {
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof info;
    info.fMask = SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC;
    info.lpVerb = L"open";
    info.lpFile = target.c_str();
    info.nShow = SW_SHOWNORMAL;
    return ShellExecuteExW(&info) != FALSE;
}

/// A packaged (Microsoft Store) app by its id; false when it is not installed.
bool activate_package(const wchar_t* id) {
    Com<IApplicationActivationManager> manager;
    DWORD pid = 0;
    return SUCCEEDED(CoCreateInstance(CLSID_ApplicationActivationManager, nullptr, CLSCTX_ALL, IID_PPV_ARGS(&manager)))
        && SUCCEEDED(manager->ActivateApplication(id, nullptr, AO_NONE, &pid));
}

std::wstring registry_text(HKEY root, const wchar_t* key, const wchar_t* name, DWORD view) {
    std::array<wchar_t, 1024> text{};
    DWORD size = static_cast<DWORD>(sizeof(wchar_t) * text.size());
    if (RegGetValueW(root, key, name, RRF_RT_REG_SZ | view, nullptr, text.data(), &size) != ERROR_SUCCESS) return {};
    return text.data();
}

std::wstring environment(const wchar_t* name) {
    std::array<wchar_t, 1024> text{};
    const DWORD length = GetEnvironmentVariableW(name, text.data(), static_cast<DWORD>(text.size()));
    return length > 0 && length < text.size() ? std::wstring(text.data(), length) : std::wstring();
}

bool is_file(const std::wstring& path) {
    const DWORD found = path.empty() ? INVALID_FILE_ATTRIBUTES : GetFileAttributesW(path.c_str());
    return found != INVALID_FILE_ATTRIBUTES && (found & FILE_ATTRIBUTE_DIRECTORY) == 0;
}

/// Where an installer registered a desktop program, else one of its usual places; "" when it is not installed.
std::wstring find_program(const wchar_t* exe, const std::vector<std::wstring>& usual) {
    const std::wstring key = std::wstring(L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\") + exe;
    for (const HKEY root : {HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}) {
        for (const DWORD view : {static_cast<DWORD>(RRF_SUBKEY_WOW6464KEY), static_cast<DWORD>(RRF_SUBKEY_WOW6432KEY)}) {
            std::wstring path = registry_text(root, key.c_str(), nullptr, view);
            if (path.size() > 1 && path.front() == L'"' && path.back() == L'"') path = path.substr(1, path.size() - 2);
            if (is_file(path)) return path;
        }
    }
    for (const std::wstring& path : usual) { if (is_file(path)) return path; }
    return {};
}

bool launch_app(const std::string& app) {
    if (app == "music") {
        if (activate_package(L"AppleInc.AppleMusicWin_nzyj5cx40ttqa!App") || activate_package(L"AppleInc.iTunes_nzyj5cx40ttqa!iTunes")) return true;
        const std::wstring itunes = find_program(L"iTunes.exe", {environment(L"ProgramFiles") + L"\\iTunes\\iTunes.exe"});
        return !itunes.empty() && shell_open(itunes);
    }
    const std::wstring tail = L"\\Netease\\CloudMusic\\cloudmusic.exe";
    std::vector<std::wstring> usual;
    for (const DWORD view : {static_cast<DWORD>(RRF_SUBKEY_WOW6464KEY), static_cast<DWORD>(RRF_SUBKEY_WOW6432KEY)}) {
        const std::wstring folder = registry_text(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Netease\\cloudmusic", L"install_dir", view);
        if (!folder.empty()) usual.push_back(folder + L"\\cloudmusic.exe");
    }
    for (const wchar_t* base : {L"ProgramFiles", L"ProgramFiles(x86)", L"LOCALAPPDATA"}) usual.push_back(environment(base) + tail);
    const std::wstring path = find_program(L"cloudmusic.exe", usual);
    return !path.empty() && shell_open(path);
}

/// The keyboard's own media keys, for apps without media controls.
bool press_media_key(WORD key) {
    std::array<INPUT, 2> strokes{};
    for (INPUT& stroke : strokes) {
        stroke.type = INPUT_KEYBOARD;
        stroke.ki.wVk = key;
        stroke.ki.dwFlags = KEYEVENTF_EXTENDEDKEY;
    }
    strokes[1].ki.dwFlags |= KEYEVENTF_KEYUP;
    return SendInput(static_cast<UINT>(strokes.size()), strokes.data(), static_cast<int>(sizeof(INPUT))) == strokes.size();
}

// MARK: reading a session

struct Track {
    std::string state = "stopped", title, artist, cover;
    double pos = 0, dur = 0;
};

/// "music", "netease" or "" for the program behind a session.
std::string app_of(const Session& session) {
    std::wstring id(session.SourceAppUserModelId());
    std::transform(id.begin(), id.end(), id.begin(), [](wchar_t c) { return c >= L'A' && c <= L'Z' ? static_cast<wchar_t>(c - L'A' + L'a') : c; });
    const auto has = [&id](const wchar_t* part) { return id.find(part) != std::wstring::npos; };
    if (has(L"applemusic") || has(L"itunes")) return "music";
    if (has(L"cloudmusic") || has(L"netease") || has(L"163music")) return "netease";
    return {};
}

double seconds(winrt::Windows::Foundation::TimeSpan span) { return std::chrono::duration<double>(span).count(); }

std::vector<std::uint8_t> read_all(const streams::IRandomAccessStreamReference& reference) {
    const auto stream = finish(reference.OpenReadAsync());
    const std::uint64_t size = stream.Size();
    if (size == 0 || size > (std::uint64_t{8} << 20U)) return {};
    const streams::DataReader reader(stream.GetInputStreamAt(0));
    const std::uint32_t loaded = finish(reader.LoadAsync(static_cast<std::uint32_t>(size)));
    std::vector<std::uint8_t> bytes(loaded);
    reader.ReadBytes(bytes);
    return bytes;
}

/// A sleeve small enough for the page (it takes 96 KB of data URL).
std::string cover_data_url(const std::vector<std::uint8_t>& image) {
    for (const float quality : {0.85f, 0.7f, 0.5f, 0.3f}) {
        const auto jpeg = make_jpeg(image.data(), image.size(), 320, 320, quality);
        if (jpeg.empty()) return {};
        if (jpeg.size() <= 65536) return "data:image/jpeg;base64," + base64_encode(jpeg);
    }
    return {};
}

}  // namespace

std::vector<std::uint8_t> make_jpeg(const std::uint8_t* image, std::size_t size, UINT max_width, UINT max_height, float quality) {
    if (image == nullptr || size == 0 || size > (std::size_t{64} << 20U) || max_width == 0 || max_height == 0) return {};
    Com<IWICImagingFactory> factory;
    Com<IWICStream> source;
    Com<IWICBitmapDecoder> decoder;
    Com<IWICBitmapFrameDecode> frame;
    UINT width = 0, height = 0;
    // WIC only reads from this memory, whatever its signature says.
    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory)))
        || FAILED(factory->CreateStream(&source)) || FAILED(source->InitializeFromMemory(const_cast<BYTE*>(image), static_cast<DWORD>(size)))
        || FAILED(factory->CreateDecoderFromStream(source.get(), nullptr, WICDecodeMetadataCacheOnDemand, &decoder))
        || FAILED(decoder->GetFrame(0, &frame)) || FAILED(frame->GetSize(&width, &height)) || width == 0 || height == 0) return {};
    const double scale = std::min<double>(1.0, std::min<double>(static_cast<double>(max_width) / width, static_cast<double>(max_height) / height));
    const UINT to_width = std::max<UINT>(1, static_cast<UINT>(std::lround(width * scale)));
    const UINT to_height = std::max<UINT>(1, static_cast<UINT>(std::lround(height * scale)));

    Com<IWICBitmapScaler> scaler;
    Com<IWICFormatConverter> pixels;
    if (FAILED(factory->CreateBitmapScaler(&scaler))
        || FAILED(scaler->Initialize(frame.get(), to_width, to_height, scale < 1 ? WICBitmapInterpolationModeFant : WICBitmapInterpolationModeNearestNeighbor))
        || FAILED(factory->CreateFormatConverter(&pixels))
        || FAILED(pixels->Initialize(scaler.get(), GUID_WICPixelFormat24bppBGR, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) return {};

    Com<IStream> memory;
    Com<IWICBitmapEncoder> encoder;
    Com<IWICBitmapFrameEncode> page;
    Com<IPropertyBag2> options;
    if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &memory)) || FAILED(factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, &encoder))
        || FAILED(encoder->Initialize(memory.get(), WICBitmapEncoderNoCache)) || FAILED(encoder->CreateNewFrame(&page, &options))) return {};
    wchar_t name[] = L"ImageQuality";
    PROPBAG2 option{};
    option.pstrName = name;
    VARIANT value{};
    value.vt = VT_R4;
    value.fltVal = quality;
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
    if (FAILED(options->Write(1, &option, &value)) || FAILED(page->Initialize(options.get())) || FAILED(page->SetSize(to_width, to_height))
        || FAILED(page->SetPixelFormat(&format)) || FAILED(page->WriteSource(pixels.get(), nullptr)) || FAILED(page->Commit()) || FAILED(encoder->Commit())) return {};

    STATSTG info{};
    if (FAILED(memory->Stat(&info, STATFLAG_NONAME)) || info.cbSize.QuadPart == 0) return {};
    std::vector<std::uint8_t> out(static_cast<std::size_t>(info.cbSize.QuadPart));
    ULONG read = 0;
    if (FAILED(memory->Seek({}, STREAM_SEEK_SET, nullptr)) || FAILED(memory->Read(out.data(), static_cast<ULONG>(out.size()), &read)) || read != out.size()) return {};
    return out;
}

// MARK: the bridge

struct SmtcBridge::Impl {
    struct Command { std::string app, cmd; std::optional<double> value; };
    /// What events may touch, from any thread. Shared: a last event can arrive while the bridge is going away.
    struct Signals {
        std::mutex mutex;
        std::condition_variable wake;
        std::deque<Command> commands;
        bool sessions = true, quitting = false;
        std::array<bool, 2> changed{}, media{};             // music, netease
    };
    struct Player {
        std::string app;
        std::size_t index = 0;
        Session session{nullptr};
        Session::MediaPropertiesChanged_revoker on_media;
        Session::PlaybackInfoChanged_revoker on_playback;
        Session::TimelinePropertiesChanged_revoker on_timeline;
        Track track;
        DWORD pid = 0;
        double sent_at = 0;
        std::string sent;                                   // the last payload without its position
    };

    OnStatus on_status;
    std::shared_ptr<Signals> signals = std::make_shared<Signals>();
    SessionManager manager{nullptr};
    SessionManager::SessionsChanged_revoker on_sessions;
    std::array<Player, 2> players;
    std::deque<std::pair<std::string, std::string>> covers;  // "title\tartist" -> data URL, the newest last
    std::thread thread;                                      // last: it uses everything above

    explicit Impl(OnStatus status) : on_status(std::move(status)) {
        players[0].app = "music";
        players[1].app = "netease";
        players[1].index = 1;
        thread = std::thread([this] { run(); });
    }

    void run() {
        winrt::init_apartment(winrt::apartment_type::multi_threaded);
        try {
            manager = finish(SessionManager::RequestAsync());
            on_sessions = manager.SessionsChanged(winrt::auto_revoke, [shared = signals](const auto&, const auto&) {
                { const std::lock_guard guard(shared->mutex); shared->sessions = true; }
                shared->wake.notify_one();
            });
        } catch (const winrt::hresult_error&) {
            manager = nullptr;                              // no media controls: the media keys still work
        }
        double next_look = 0;
        for (;;) {
            std::deque<Command> commands;
            std::array<bool, 2> changed{}, fresh_media{};
            bool sessions = false;
            {
                std::unique_lock guard(signals->mutex);
                const auto due = [this] {
                    return signals->quitting || signals->sessions || !signals->commands.empty() || signals->changed[0] || signals->changed[1];
                };
                signals->wake.wait_for(guard, std::chrono::milliseconds(2000), due);
                // Several events announce one change: act once, shortly after the first.
                if (!signals->quitting && signals->commands.empty() && due()) signals->wake.wait_for(guard, std::chrono::milliseconds(120), [this] { return signals->quitting; });
                if (signals->quitting) break;
                commands.swap(signals->commands);
                changed = std::exchange(signals->changed, {});
                fresh_media = std::exchange(signals->media, {});
                sessions = std::exchange(signals->sessions, false);
            }
            const double now = uptime();
            if (sessions) attempt([this] { find_sessions(); });
            if (now >= next_look) { next_look = now + 2; look_for_apps(); }
            for (Player& p : players) {
                if (changed[p.index] || sessions) attempt([&] { announce(p, fresh_media[p.index]); });
            }
            for (const Command& command : commands) attempt([&] { carry_out(command); });
        }
        for (Player& p : players) p = Player{};
        on_sessions.revoke();
        manager = nullptr;
        winrt::uninit_apartment();
    }

    /// An app that quits in the middle of an answer is an everyday event, not an error.
    template <typename Work>
    static void attempt(Work&& work) {
        try { work(); } catch (const winrt::hresult_error&) {} catch (const std::exception&) {}
    }

    void find_sessions() {
        std::array<Session, 2> found{Session{nullptr}, Session{nullptr}};
        if (manager) {
            for (const Session& session : manager.GetSessions()) {
                const std::string app = app_of(session);
                for (const Player& p : players) {
                    // An app with two sessions: the one that plays.
                    if (p.app == app && (!found[p.index] || status_of(session) == PlaybackStatus::Playing)) found[p.index] = session;
                }
            }
        }
        for (Player& p : players) {
            if (p.session == found[p.index]) continue;
            p.on_media.revoke();
            p.on_playback.revoke();
            p.on_timeline.revoke();
            p.session = found[p.index];
            if (!p.session) continue;
            const auto tell = [shared = signals, index = p.index](bool new_media) {
                return [shared, index, new_media](const auto&, const auto&) {
                    { const std::lock_guard guard(shared->mutex); shared->changed[index] = true; if (new_media) shared->media[index] = true; }
                    shared->wake.notify_one();
                };
            };
            p.on_media = p.session.MediaPropertiesChanged(winrt::auto_revoke, tell(true));
            p.on_playback = p.session.PlaybackInfoChanged(winrt::auto_revoke, tell(false));
            p.on_timeline = p.session.TimelinePropertiesChanged(winrt::auto_revoke, tell(false));
        }
    }

    static PlaybackStatus status_of(const Session& session) {
        const auto info = session.GetPlaybackInfo();
        return info ? info.PlaybackStatus() : PlaybackStatus::Closed;
    }

    /// Starting and quitting are news of their own.
    void look_for_apps() {
        for (Player& p : players) {
            const DWORD pid = find_music_app(p.app), before = std::exchange(p.pid, pid);
            if ((pid != 0) == (before != 0)) continue;
            if (pid == 0) p.track = {};
            p.sent.clear();
            on_status(payload(p));
        }
    }

    /// Reads the song, the state and the time. True when there is a session to read from.
    bool read(Player& p, bool fresh_media) {
        if (!p.session) return false;
        Track next;
        const PlaybackStatus status = status_of(p.session);
        next.state = status == PlaybackStatus::Playing || status == PlaybackStatus::Changing ? "playing" : status == PlaybackStatus::Paused ? "paused" : "stopped";
        if (const auto time = p.session.GetTimelineProperties()) {
            next.dur = std::max<double>(0, seconds(time.EndTime() - time.StartTime()));
            next.pos = std::max<double>(0, seconds(time.Position() - time.StartTime()));
            // The position is as old as its time stamp; apps that never set one leave it centuries back.
            const double age = seconds(winrt::clock::now() - time.LastUpdatedTime());
            if (next.state == "playing" && age > 0 && age < 6 * 3600) next.pos += age;
            if (next.dur > 0) next.pos = std::min<double>(next.pos, next.dur);
        }
        const auto properties = finish(p.session.TryGetMediaPropertiesAsync());
        next.title = clip_text(winrt::to_string(properties.Title()), 120);
        next.artist = clip_text(winrt::to_string(properties.Artist()), 120);
        if (!next.title.empty()) next.cover = cover(next.title + "\t" + next.artist, properties.Thumbnail(), fresh_media);
        p.track = next;
        return true;
    }

    /// A song's sleeve. New media events ask again: players announce the title first and the right picture later.
    std::string cover(const std::string& key, const streams::IRandomAccessStreamReference& thumbnail, bool fresh) {
        const auto known = std::find_if(covers.begin(), covers.end(), [&key](const auto& c) { return c.first == key; });
        if (known != covers.end() && (!fresh || !thumbnail)) return known->second;
        std::string url;
        if (thumbnail) attempt([&] { url = cover_data_url(read_all(thumbnail)); });
        if (url.empty()) return known != covers.end() ? known->second : std::string();
        if (known != covers.end()) covers.erase(known);
        covers.emplace_back(key, url);
        if (covers.size() > 12) covers.pop_front();
        return url;
    }

    Json payload(const Player& p, const std::string& hint = {}) const {
        const bool running = p.pid != 0 || p.session != nullptr;
        Json out = Json::object({{"app", p.app}, {"running", running}, {"state", running ? p.track.state : std::string("stopped")}, {"title", p.track.title},
                                 {"artist", p.track.artist}, {"pos", p.track.pos}, {"dur", p.track.dur}, {"inferred", false}});
        if (!p.track.cover.empty()) out.set("coverDataUrl", p.track.cover);
        if (!hint.empty()) out.set("hint", hint);
        return out;
    }

    /// Sends what an event changed. A ticking position alone is not worth a message: the page counts on by itself.
    void announce(Player& p, bool fresh_media) {
        const double before = p.track.pos + (p.track.state == "playing" ? uptime() - p.sent_at : 0);
        if (!read(p, fresh_media)) { p.track = {}; }
        Json now = payload(p);
        now.set("pos", 0);
        std::string text = now.dump();
        if (text == p.sent && std::abs(p.track.pos - before) < 1.5) { p.track.pos = before; return; }
        p.sent = std::move(text);
        p.sent_at = uptime();
        on_status(payload(p));
    }

    void carry_out(const Command& command) {
        Player& p = players[command.app == "music" ? 0 : 1];
        const std::string& cmd = command.cmd;
        if (cmd == "openweb") {
            if (command.app == "netease") shell_open(L"https://music.163.com");
            return;
        }
        p.pid = find_music_app(p.app);
        const bool running = p.pid != 0 || p.session != nullptr;
        if (cmd == "launch") { launch(p, running); return; }

        std::string hint;
        if (cmd == "volume") {
            if (command.value && p.pid != 0 && !set_app_volume(p.pid, static_cast<int>(std::lround(std::clamp<double>(*command.value, 0, 100))))) {
                hint = "播放一首歌后即可调节音量";
            }
        } else if (cmd != "status" && running) {
            if (!transport(p, cmd)) hint = "没有收到回应 · 可直接在应用里控制播放";
            // The app needs a moment before its answer is true. Its own events bring whatever comes later.
            std::this_thread::sleep_for(std::chrono::milliseconds(200));
        }
        if (!read(p, false)) p.track = {};
        if (hint.empty() && running && !p.session) {
            hint = p.app == "music" ? "Apple Music 正在运行 · 点播放即可同步曲目" : "网易云音乐正在运行 · 请在其设置中开启系统媒体控件（SMTC）以同步歌名";
        }
        Json out = payload(p, hint);
        if (const auto volume = p.pid != 0 ? app_volume(p.pid) : std::nullopt) out.set("volume", *volume);
        p.sent_at = uptime();
        on_status(out);
    }

    /// Through the app's media session, else with the keyboard's media keys.
    bool transport(const Player& p, const std::string& cmd) {
        bool done = false;
        if (p.session) {
            const bool playing = status_of(p.session) == PlaybackStatus::Playing;
            if ((cmd == "play" && playing) || (cmd == "pause" && !playing)) return true;
            attempt([&] {
                done = cmd == "playpause" ? finish(p.session.TryTogglePlayPauseAsync()) : cmd == "play" ? finish(p.session.TryPlayAsync())
                     : cmd == "pause" ? finish(p.session.TryPauseAsync()) : cmd == "next" ? finish(p.session.TrySkipNextAsync())
                     : finish(p.session.TrySkipPreviousAsync());
            });
        }
        return done || press_media_key(cmd == "next" ? VK_MEDIA_NEXT_TRACK : cmd == "prev" ? VK_MEDIA_PREV_TRACK : VK_MEDIA_PLAY_PAUSE);
    }

    void launch(Player& p, bool running) {
        if (launch_app(p.app)) {
            // Already open: say nothing about the song, so a playing one is not reported as stopped.
            if (running) return;
            on_status(Json::object({{"app", p.app}, {"running", true}, {"state", "stopped"},
                                    {"hint", p.app == "music" ? "已启动 Apple Music，点播放即可同步" : "已启动网易云音乐，可直接在网易云或音响面板控制播放"}}));
            return;
        }
        const bool music = p.app == "music";
        shell_open(music ? L"ms-windows-store://pdp/?ProductId=9PFHDD62MXS1" : L"https://music.163.com/#/download");
        on_status(Json::object({{"app", p.app}, {"running", false}, {"state", "stopped"},
                                {"hint", music ? "尚未安装 Apple Music · 已打开 Microsoft Store" : "尚未安装网易云音乐 · 已打开官网下载页"}}));
    }
};

SmtcBridge::SmtcBridge(OnStatus on_status) : impl_(std::make_unique<Impl>(std::move(on_status))) {}
SmtcBridge::~SmtcBridge() { stop(); }

void SmtcBridge::command(const std::string& app, const std::string& cmd, std::optional<double> value) {
    static constexpr std::array<std::string_view, 9> known{"status", "playpause", "play", "pause", "next", "prev", "launch", "volume", "openweb"};
    if (!impl_ || (app != "music" && app != "netease") || std::find(known.begin(), known.end(), cmd) == known.end()) return;
    {
        const std::lock_guard guard(impl_->signals->mutex);
        if (impl_->signals->commands.size() >= 32) return;             // a hanging app: do not pile up
        impl_->signals->commands.push_back({app, cmd, value});
    }
    impl_->signals->wake.notify_one();
}

void SmtcBridge::stop() {
    if (!impl_) return;
    { const std::lock_guard guard(impl_->signals->mutex); impl_->signals->quitting = true; }
    impl_->signals->wake.notify_one();
    if (impl_->thread.joinable()) impl_->thread.join();
    impl_.reset();
}

}  // namespace house
