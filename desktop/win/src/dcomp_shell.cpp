// dcomp_shell.cpp - one UI thread owns everything here. Other threads (music, sound, pictures, covers) reach it
// through post() only, and nothing on it ever waits for them.
#include "dcomp_shell.hpp"

#include <windowsx.h>
#include <d3d11.h>
#include <dcomp.h>
#include <dwmapi.h>
#include <dxgi1_2.h>
#include <ole2.h>
#include <shellapi.h>
#include <shlobj.h>
#include <winhttp.h>

#include <wrl.h>
#include <wil/com.h>
#include <wil/resource.h>

#include <WebView2.h>
#include <WebView2EnvironmentOptions.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <deque>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include "arcade_server.hpp"
#include "homography.hpp"
#include "http_proto.hpp"
#include "smtc_bridge.hpp"
#include "wall_scripts.hpp"
#include "wasapi_stage.hpp"

#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dcomp.lib")
#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "uuid.lib")
#pragma comment(lib, "winhttp.lib")

namespace house {

namespace {

using Microsoft::WRL::Callback;
template <typename T> using Com = wil::com_ptr_nothrow<T>;

constexpr wchar_t kWindowClass[] = L"HouseDesktopWindow";
constexpr wchar_t kTitle[] = L"我的小屋 · 七扇门";
constexpr UINT WM_APP_TASK = WM_APP + 1, WM_APP_VSYNC = WM_APP + 2;
constexpr std::uint32_t kIndigo = 0xFF161228, kSkirtColour = 0xFF161214;
constexpr double kSkirt = 48;                               // how far the dark wall reaches past a parked page's edges

// MARK: portable helpers (no Windows in here)
// [portable]

struct WebAddress {
    std::string scheme, host, path;                         // lower case, lower case, as it is
    int port = 0;
};

/// An absolute URL with a host. Nothing for user names, spaces, control characters and backslashes: browsers and
/// parsers disagree about those.
std::optional<WebAddress> parse_address(std::string_view url) {
    if (url.size() > 8192) return std::nullopt;
    for (const char c : url) {
        const auto byte = static_cast<unsigned char>(c);
        if (byte <= 0x20 || byte == 0x7F || c == '\\') return std::nullopt;
    }
    const std::size_t colon = url.find("://");
    if (colon == std::string_view::npos || colon == 0) return std::nullopt;
    WebAddress out;
    out.scheme = ascii_lower(url.substr(0, colon));
    const std::string_view rest = url.substr(colon + 3);
    const std::size_t end = std::min<std::size_t>(rest.find_first_of("/?#"), rest.size());
    std::string_view authority = rest.substr(0, end);
    out.path = std::string(rest.substr(end, rest.find_first_of("?#", end) == std::string_view::npos ? std::string_view::npos : rest.find_first_of("?#", end) - end));
    if (authority.find('@') != std::string_view::npos) return std::nullopt;
    out.port = out.scheme == "https" ? 443 : out.scheme == "http" ? 80 : 0;
    const std::size_t bracket = authority.rfind(']'), mark = authority.rfind(':');
    if (mark != std::string_view::npos && (bracket == std::string_view::npos || mark > bracket)) {
        const std::string_view digits = authority.substr(mark + 1);
        if (digits.size() > 5) return std::nullopt;
        int port = 0;
        for (const char c : digits) {
            if (c < '0' || c > '9') return std::nullopt;
            port = port * 10 + (c - '0');
        }
        if (port > 65535) return std::nullopt;
        if (!digits.empty()) out.port = port;
        authority = authority.substr(0, mark);
    }
    out.host = ascii_lower(authority);
    if (!out.host.empty() && out.host.back() == '.') out.host.pop_back();
    if (out.host.empty()) return std::nullopt;
    return out;
}

/// `host` is `domain` or one of its subdomains.
bool in_domain(std::string_view host, std::string_view domain) {
    return host == domain || (host.size() > domain.size() && host.ends_with(domain) && host[host.size() - domain.size() - 1] == '.');
}

bool all_digits(std::string_view text, std::size_t least, std::size_t most) {
    return text.size() >= least && text.size() <= most && std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; });
}

/// Strict Base64: whole groups, padding only at the end. Empty when it is anything else.
std::vector<std::uint8_t> base64_decode(std::string_view text) {
    if (text.empty() || text.size() % 4 != 0) return {};
    const std::size_t padding = text.ends_with("==") ? 2U : text.ends_with("=") ? 1U : 0U;
    std::vector<std::uint8_t> out;
    out.reserve(text.size() / 4 * 3);
    std::uint32_t bits = 0;
    for (std::size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        std::uint32_t value = 0;
        if (c >= 'A' && c <= 'Z') value = static_cast<std::uint32_t>(c - 'A');
        else if (c >= 'a' && c <= 'z') value = static_cast<std::uint32_t>(c - 'a') + 26U;
        else if (c >= '0' && c <= '9') value = static_cast<std::uint32_t>(c - '0') + 52U;
        else if (c == '+') value = 62;
        else if (c == '/') value = 63;
        else if (c != '=' || i < text.size() - padding) return {};
        bits = (bits << 6U) | value;
        if (i % 4 == 3) {
            out.push_back(static_cast<std::uint8_t>((bits >> 16U) & 0xFFU));
            out.push_back(static_cast<std::uint8_t>((bits >> 8U) & 0xFFU));
            out.push_back(static_cast<std::uint8_t>(bits & 0xFFU));
        }
    }
    out.resize(out.size() - padding);
    return out;
}

/// A finite number, or nothing.
std::optional<double> number(const Json& value) {
    if (!value.is_number() || !std::isfinite(value.as_double())) return std::nullopt;
    return value.as_double();
}

/// Where the page's corners are in the house's CSS pixels: tl, tr, br, bl.
struct Quad {
    std::array<double, 8> at{};
    double viewport = 0;
};
std::optional<Quad> read_quad(const Json& value) {
    static constexpr std::array<const char*, 8> names{"tlx", "tly", "trx", "try", "brx", "bry", "blx", "bly"};
    Quad out;
    for (std::size_t i = 0; i < names.size(); ++i) {
        const auto n = number(value.get(names[i]));
        if (!n) return std::nullopt;
        out.at[i] = *n;
    }
    const auto viewport = number(value.get("viewportHeight"));
    if (!viewport || *viewport <= 0) return std::nullopt;
    out.viewport = *viewport;
    return out;
}
/// More than a quarter of a CSS pixel apart at any corner.
bool has_moved(const Quad& a, const Quad& b) {
    for (std::size_t i = 0; i < a.at.size(); ++i) { if (std::abs(a.at[i] - b.at[i]) > 0.25) return true; }
    return std::abs(a.viewport - b.viewport) > 0.25;
}
/// A quad on its way to the glass, and when it came in.
struct QueuedQuad {
    Quad quad;
    double arrived = 0;
};

/// A docked page's place in the house's CSS pixels.
struct Place { double x = 0, y = 0, width = 0, height = 0, viewport = 0; };
std::optional<Place> read_place(const Json& value) {
    const auto x = number(value.get("x")), y = number(value.get("y")), width = number(value.get("width")), height = number(value.get("height"));
    const auto viewport = number(value.get("viewportHeight"));
    if (!x || !y || !width || !height || !viewport || *width <= 0 || *height <= 0 || *viewport <= 0) return std::nullopt;
    return Place{*x, *y, *width, *height, *viewport};
}
// [/portable]

// MARK: small Windows helpers

/// Calls a getter that hands out a CoTaskMem string.
template <typename Object, typename Getter>
std::string text_of(Object* object, Getter getter) {
    wil::unique_cotaskmem_string text;
    return object != nullptr && SUCCEEDED((object->*getter)(&text)) && text ? narrow(text.get()) : std::string();
}

std::wstring data_folder(const wchar_t* name) {
    wil::unique_cotaskmem_string base;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_CREATE, nullptr, &base))) return {};
    std::wstring path = std::wstring(base.get()) + L"\\MyLittleHouse\\WebView2\\" + name;
    std::error_code ignored;
    std::filesystem::create_directories(path, ignored);
    return path;
}

using Internet = wil::unique_any<HINTERNET, decltype(&::WinHttpCloseHandle), ::WinHttpCloseHandle>;

/// An image of at most 1 MB as a data URL, or "". For a background thread; the caller has checked the host.
std::string fetch_image(const std::string& url) {
    const std::wstring wide = widen(url);
    URL_COMPONENTS parts{};
    parts.dwStructSize = sizeof parts;
    parts.dwHostNameLength = parts.dwUrlPathLength = parts.dwExtraInfoLength = static_cast<DWORD>(-1);
    if (!WinHttpCrackUrl(wide.c_str(), static_cast<DWORD>(wide.size()), 0, &parts) || parts.nScheme != INTERNET_SCHEME_HTTPS) return {};
    const std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
    std::wstring path(parts.lpszUrlPath, parts.dwUrlPathLength + parts.dwExtraInfoLength);
    path.resize(std::min<std::size_t>(path.find(L'#'), path.size()));
    if (path.empty()) path = L"/";

    const Internet session(WinHttpOpen(L"Mozilla/5.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
    if (!session) return {};
    WinHttpSetTimeouts(session.get(), 2000, 2000, 2000, 3000);
    const Internet connection(WinHttpConnect(session.get(), host.c_str(), parts.nPort, 0));
    if (!connection) return {};
    const Internet request(WinHttpOpenRequest(connection.get(), L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE));
    if (!request || !WinHttpSendRequest(request.get(), WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) || !WinHttpReceiveResponse(request.get(), nullptr)) return {};

    DWORD status = 0, size = sizeof status;
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX) || status < 200 || status > 299) return {};
    std::array<wchar_t, 128> type{};
    size = static_cast<DWORD>(sizeof(wchar_t) * type.size());
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_CONTENT_TYPE, WINHTTP_HEADER_NAME_BY_INDEX, type.data(), &size, WINHTTP_NO_HEADER_INDEX)) return {};
    std::string mime = ascii_lower(narrow(type.data()));
    mime = std::string(trim_space(std::string_view(mime).substr(0, mime.find(';'))));
    if (!mime.starts_with("image/") || mime.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789/.+-") != std::string::npos) return {};

    std::vector<std::uint8_t> bytes;
    const double deadline = uptime() + 6;
    for (;;) {
        std::array<std::uint8_t, 16384> chunk{};
        DWORD read = 0;
        if (!WinHttpReadData(request.get(), chunk.data(), static_cast<DWORD>(chunk.size()), &read) || uptime() > deadline) return {};
        if (read == 0) break;
        bytes.insert(bytes.end(), chunk.begin(), chunk.begin() + read);
        if (bytes.size() > 1048576) return {};
    }
    return bytes.empty() ? std::string() : "data:" + mime + ";base64," + base64_encode(bytes);
}

/// Opens a checked http(s) address in the user's own browser.
void open_outside(const std::string& url) { ShellExecuteW(nullptr, L"open", widen(url).c_str(), nullptr, nullptr, SW_SHOWNORMAL); }

const char* describe(COREWEBVIEW2_WEB_ERROR_STATUS status) {
    switch (status) {
    case COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED: return "找不到这个网站的服务器";
    case COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED: return "似乎没有连接到互联网";
    case COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT: return "请求超时";
    case COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE:
    case COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT:
    case COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET: return "无法连接到服务器";
    case COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT:
    case COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED:
    case COREWEBVIEW2_WEB_ERROR_STATUS_CLIENT_CERTIFICATE_CONTAINS_ERRORS:
    case COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED:
    case COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID: return "这个网站的安全证书无效";
    default: return "页面加载失败";
    }
}

// Media in the page and in its same-origin frames (NetEase plays inside one).
constexpr std::string_view kMediaList = R"JS(
  const all = [];
  const walk = doc => {
    all.push(...doc.querySelectorAll('video, audio'));
    for (const f of doc.querySelectorAll('iframe')) { try { if (f.contentDocument) walk(f.contentDocument); } catch (_) {} }
  };
  walk(document);
  const live = all.filter(v => !v.paused && !v.ended);
)JS";
std::string media_script(std::string_view body) { return "(() => {" + std::string(kMediaList) + std::string(body) + "})();"; }

/// Posts one message per refresh of the screen while it is armed. The waiting happens on its own thread.
class VsyncTicker {
public:
    void start(HWND window) {
        window_ = window;
        thread_ = std::thread([this] { run(); });
    }
    void arm(bool on) {
        {
            const std::lock_guard guard(mutex_);
            if (armed_ == on) return;
            armed_ = on;
        }
        wake_.notify_one();
    }
    /// Called for each message; when the newest refresh began.
    double taken() {
        posted_ = false;
        return refreshed_at_;
    }
    void stop() {
        {
            const std::lock_guard guard(mutex_);
            stopping_ = true;
        }
        wake_.notify_one();
        if (thread_.joinable()) thread_.join();
    }
    ~VsyncTicker() { stop(); }

private:
    void run() {
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
        for (;;) {
            {
                std::unique_lock guard(mutex_);
                wake_.wait(guard, [this] { return stopping_ || armed_; });
                if (stopping_) return;
            }
            const double before = uptime();
            // Without a display (locked session, remote desktop) it fails or returns at once.
            if (FAILED(DwmFlush()) || uptime() - before < 0.0005) Sleep(8);
            refreshed_at_ = uptime();
            if (!posted_.exchange(true) && !PostMessageW(window_, WM_APP_VSYNC, 0, 0)) posted_ = false;
        }
    }
    HWND window_ = nullptr;
    std::mutex mutex_;
    std::condition_variable wake_;
    bool armed_ = false, stopping_ = false;
    std::atomic<bool> posted_{false};
    std::atomic<double> refreshed_at_{0.0};
    std::thread thread_;
};

/// One room's web page. It says what the page should be; the browser follows as soon as it exists.
struct WallSlot {
    explicit WallSlot(std::string name) : owner(std::move(name)) {}
    std::string owner;

    // What the house asked for.
    bool parked = false, suspended = false, keep_audio = false, fill = false, is_private = false, private_requested = false;
    double base_width = 1120, base_height = 560;
    std::optional<Place> place;                             // docked
    std::optional<Quad> shown;                              // parked: on the glass
    std::deque<QueuedQuad> pending;                         // and waiting for their refresh, oldest first
    double moved_at = 0;                                    // when the picture last moved
    std::string command_url;                                // asked for and not committed yet
    std::string last_url;                                   // where it was, for when its browser is gone
    std::string error;
    unsigned park_token = 0;

    // What the page said.
    bool loading = false;
    std::optional<Json> media;
    double media_at = 0, media_sent_at = 0;
    Json stereo_meta = Json::object();
    std::string cover_url, cover_data_url, fetching_cover;

    // The browser.
    bool creating = false;
    Com<ICoreWebView2Controller> controller;
    Com<ICoreWebView2CompositionController> composition;
    Com<ICoreWebView2> core;
    RECT bounds{};
    double scale = 0;
    HCURSOR cursor = nullptr;

    // Its picture: container { skirt, page }.
    Com<IDCompositionVisual2> container, skirt, page;
    Com<IDCompositionEffectGroup> effect;
    Com<IDCompositionMatrixTransform3D> matrix;
    Com<IDCompositionRectangleClip> clip;
    IDCompositionVisual2* layer = nullptr;                  // the parent it is in now

    [[nodiscard]] bool docked() const { return !parked && !suspended; }
};
using Slot = std::shared_ptr<WallSlot>;

}  // namespace

// MARK: the shell

struct DcompShell::Impl {
    HINSTANCE instance;
    ArcadeServer& server;
    std::wstring error;
    HWND window = nullptr;
    bool closing = false, minimized = false, leaving = false;

    // Composition
    Com<IDCompositionDesktopDevice> composer;
    Com<IDCompositionTarget> target;
    Com<IDCompositionVisual2> root, backdrop, parked_layer, house_visual, docked_layer, splash;
    Com<IDCompositionSurface> indigo, skirt_colour;
    Com<ID3D11Device> painter;

    // The house
    Com<ICoreWebView2Environment> house_env, wall_env;
    Com<ICoreWebView2Controller> house_controller;
    Com<ICoreWebView2CompositionController> house_composition;
    Com<ICoreWebView2CompositionController3> house_drops;
    Com<ICoreWebView2> house;
    HCURSOR house_cursor = LoadCursorW(nullptr, IDC_ARROW);
    int house_deaths = 0;
    double house_died_at = 0;

    // The walls
    std::map<std::string, Slot> slots;
    std::string active_owner = "webroom";
    bool wall_env_asked = false;
    DWORD wall_pid = 0;
    DWORD house_pid = 0;

    // Mouse
    enum class Under { nothing, house, wall };
    Under hovered = Under::nothing;
    std::optional<Under> captured;
    bool tracking = false;
    bool locked = false, lock_game = false, cursor_hidden = false;
    double lock_id = 0;
    double delta_x = 0, delta_y = 0;
    std::optional<POINT> absolute;                          // the last position of a mouse that reports positions
    RECT lock_clip{};
    std::set<int> held;

    // Full screen
    bool fullscreen = false, page_fullscreen = false;
    WINDOWPLACEMENT placement{};
    unsigned fullscreen_token = 0;

    // Sound and Shared TV
    std::optional<WallStageRequest> stage_request;
    std::unique_ptr<WasapiWallAudioStage> stage;
    std::map<std::string, std::string> native_states;
    bool sharing = false, snapshot_busy = false, encoding = false, tv_native = false, tv_denied_told = false;
    unsigned tv_generation = 0, snapshot_id = 0;
    double snapshot_at = 0, next_frame = 0;
    UINT tv_width = 1280;
    DWORD tv_audio_pid = 0;                                 // whose sound was asked for; 0: nobody's
    WasapiTvAudioCapturer tv_audio;
    std::unique_ptr<SmtcBridge> music;

    // Work from other threads and for later
    std::mutex tasks_mutex;
    std::deque<std::function<void()>> tasks;
    std::map<UINT_PTR, std::function<void()>> timers;
    UINT_PTR next_timer = 1;
    VsyncTicker ticker;
    TaskThread encoder, net;

    struct DropTarget;
    Microsoft::WRL::ComPtr<IDropTarget> drop_target;
    /// Answers of the browser that arrive after the shell has gone must not touch it.
    std::shared_ptr<bool> alive = std::make_shared<bool>(true);

    Impl(HINSTANCE app, ArcadeServer& arcade) : instance(app), server(arcade) {}
    ~Impl() {
        shutdown();
        if (window != nullptr) DestroyWindow(window);
        alive.reset();
    }

    // MARK: tasks

    void post(std::function<void()> job) {
        {
            const std::lock_guard guard(tasks_mutex);
            tasks.push_back(std::move(job));
        }
        PostMessageW(window, WM_APP_TASK, 0, 0);
    }
    void run_tasks() {
        std::deque<std::function<void()>> now;
        {
            const std::lock_guard guard(tasks_mutex);
            now.swap(tasks);
        }
        for (const auto& job : now) { if (!closing) job(); }
    }
    void after(UINT milliseconds, std::function<void()> job) {
        const UINT_PTR id = next_timer++;
        timers[id] = std::move(job);
        SetTimer(window, id, milliseconds, nullptr);
    }
    void on_timer(UINT_PTR id) {
        KillTimer(window, id);
        const auto found = timers.find(id);
        if (found == timers.end()) return;
        const auto job = std::move(found->second);
        timers.erase(found);
        if (!closing) job();
    }

    void accept_drops();                                    // below, after DropTarget

    // MARK: geometry

    [[nodiscard]] double scale() const { return static_cast<double>(GetDpiForWindow(window)) / 96.0; }
    [[nodiscard]] SIZE client() const {
        RECT r{};
        GetClientRect(window, &r);
        return {r.right, r.bottom};
    }
    [[nodiscard]] bool is_active() const { return !leaving && GetForegroundWindow() == window; }

    // MARK: pages

    [[nodiscard]] bool is_house_url(std::string_view url) const {
        const auto address = parse_address(url);
        return address && address->port == server.port() && (address->host == "127.0.0.1" || address->host == "localhost" || address->host == "[::1]");
    }
    /// The house's own pages: http://127.0.0.1:<port>/arcade...
    [[nodiscard]] bool is_house_page(std::string_view url) const {
        const auto address = parse_address(url);
        return address && address->scheme == "http" && address->host == "127.0.0.1" && address->port == server.port()
            && (address->path == "/arcade" || address->path.starts_with("/arcade/"));
    }
    /// A web page a wall may show: http or https, no user name, not the house itself.
    [[nodiscard]] bool is_website(std::string_view url) const {
        const auto address = parse_address(url);
        return address && (address->scheme == "http" || address->scheme == "https") && !is_house_url(url);
    }

    static void run_script(ICoreWebView2* page, const std::string& script) {
        if (page != nullptr && !script.empty()) page->ExecuteScript(widen(script).c_str(), nullptr);
    }
    void tell_house(const std::string& script) const { run_script(house.get(), script); }
    /// `function` gets the payload as an argument: a page's words never become source code.
    void tell_house(std::string_view function, const Json& payload) const {
        const std::string json = payload.dump();
        if (!json.empty()) tell_house("((payload) => { " + std::string(function) + "?.(payload); })(" + json + ");");
    }

    [[nodiscard]] Slot active() const {
        const auto found = slots.find(active_owner);
        return found == slots.end() ? nullptr : found->second;
    }
    /// The page that is docked in front of the house, if there is one.
    [[nodiscard]] Slot docked() const {
        const Slot slot = active();
        return slot && slot->docked() ? slot : nullptr;
    }
    /// The page's address; "" before its first one.
    static std::string page_url(const WallSlot& slot) {
        const std::string url = text_of(slot.core.get(), &ICoreWebView2::get_Source);
        return url == "about:blank" ? std::string() : url;
    }
    static std::string host_of(std::string_view url) {
        const auto address = parse_address(url);
        return address ? address->host : std::string();
    }

    // MARK: window

    bool create(int show) {
        WNDCLASSEXW type{};
        type.cbSize = sizeof type;
        type.style = CS_DBLCLKS;
        type.lpfnWndProc = &Impl::window_proc;
        type.hInstance = instance;
        type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        type.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
        if (type.hIcon == nullptr) type.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
        type.lpszClassName = kWindowClass;
        if (RegisterClassExW(&type) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return fail(L"无法注册窗口。");
        CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP, kWindowClass, kTitle, WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, CW_USEDEFAULT, CW_USEDEFAULT,
                        nullptr, nullptr, instance, this);
        if (window == nullptr) return fail(L"无法创建窗口。");
        const BOOL dark = TRUE;
        DwmSetWindowAttribute(window, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof dark);
        center();
        if (!compose()) return fail(L"无法初始化 DirectComposition，请更新显卡驱动后重试。");

        ticker.start(window);
        accept_drops();
        music = std::make_unique<SmtcBridge>([this](const Json& status) { post([this, status] { on_music(status); }); });
        if (is_process_loopback_supported() && (read_setting(L"Muted-music") || read_setting(L"Muted-netease"))) ensure_stage();
        ShowWindow(window, show);
        UpdateWindow(window);
        after(4000, [this] { lift_splash(); });
        create_house();
        return true;
    }
    bool fail(const wchar_t* message) {
        error = message;
        return false;
    }

    [[nodiscard]] SIZE outer_size(int width, int height) const {
        const UINT dpi = GetDpiForWindow(window);
        RECT r{0, 0, MulDiv(width, static_cast<int>(dpi), 96), MulDiv(height, static_cast<int>(dpi), 96)};
        AdjustWindowRectExForDpi(&r, WS_OVERLAPPEDWINDOW, FALSE, WS_EX_NOREDIRECTIONBITMAP, dpi);
        return {r.right - r.left, r.bottom - r.top};
    }
    void center() const {
        MONITORINFO monitor{};
        monitor.cbSize = sizeof monitor;
        if (!GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTOPRIMARY), &monitor)) return;
        const RECT& area = monitor.rcWork;
        const SIZE wanted = outer_size(1360, 880);
        const LONG width = std::min<LONG>(wanted.cx, area.right - area.left), height = std::min<LONG>(wanted.cy, area.bottom - area.top);
        SetWindowPos(window, nullptr, area.left + (area.right - area.left - width) / 2, area.top + (area.bottom - area.top - height) / 2, width, height, SWP_NOZORDER | SWP_NOACTIVATE);
    }

    static LRESULT CALLBACK window_proc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
        if (message == WM_NCCREATE) {
            auto* const self = static_cast<Impl*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
            self->window = hwnd;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        }
        auto* const self = reinterpret_cast<Impl*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (self == nullptr) return DefWindowProcW(hwnd, message, wp, lp);
        const std::optional<LRESULT> answer = self->on_message(message, wp, lp);
        if (message == WM_NCDESTROY) {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            self->window = nullptr;
        }
        return answer ? *answer : DefWindowProcW(hwnd, message, wp, lp);
    }

    /// Nothing: Windows' own answer.
    std::optional<LRESULT> on_message(UINT message, WPARAM wp, LPARAM lp) {
        switch (message) {
        case WM_APP_TASK: run_tasks(); return 0;
        case WM_APP_VSYNC: on_vsync(); return 0;
        case WM_TIMER: on_timer(wp); return 0;
        case WM_ERASEBKGND: return 1;
        case WM_PAINT: ValidateRect(window, nullptr); return 0;
        case WM_SIZE:
            minimized = wp == SIZE_MINIMIZED;
            if (house_controller) house_controller->put_IsVisible(minimized ? FALSE : TRUE);
            if (!minimized) layout();
            return 0;
        case WM_MOVE:
        case WM_MOVING:
            if (house_controller) house_controller->NotifyParentWindowPositionChanged();
            for (const auto& [name, slot] : slots) { if (slot->controller) slot->controller->NotifyParentWindowPositionChanged(); }
            return std::nullopt;
        case WM_DPICHANGED: {
            const RECT& r = *reinterpret_cast<const RECT*>(lp);
            SetWindowPos(window, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            layout();
            return 0;
        }
        case WM_DISPLAYCHANGE: check_colours(); layout(); return std::nullopt;
        case WM_GETMINMAXINFO: {
            const SIZE least = outer_size(720, 540);
            reinterpret_cast<MINMAXINFO*>(lp)->ptMinTrackSize = {least.cx, least.cy};
            return 0;
        }
        case WM_ACTIVATE:
            leaving = LOWORD(wp) == WA_INACTIVE;            // from here on nothing may take the focus back
            if (leaving) {
                unlock_pointer(true, "blur");
            } else {
                post([this] { check_colours(); tell_house("window.houseCheckGl?.()"); });
            }
            return std::nullopt;                            // Windows gives the window the focus; WM_SETFOCUS passes it on
        case WM_SETFOCUS: give_focus(); return 0;
        // Alt alone is the house's: held down it lends the cursor (immersion.js hears it in the page, which has the
        // focus). When the bare window gets it instead, it must not open the window's menu or beep.
        case WM_SYSKEYUP:
            if (wp == VK_MENU) return 0;
            return std::nullopt;
        case WM_KEYDOWN:
        case WM_SYSKEYDOWN:
            if (wp == VK_MENU) return 0;
            if (on_key(static_cast<UINT>(wp), (lp & (LPARAM{1} << 30)) != 0, (lp & (LPARAM{1} << 29)) != 0)) return 0;
            return std::nullopt;
        // Unclaimed Alt combinations: no menu, no beep.
        case WM_MENUCHAR: return MAKELRESULT(0, MNC_CLOSE);
        case WM_SYSCHAR:
            if (wp == VK_SPACE) return std::nullopt;        // Alt+Space, the window's own menu
            return 0;
        case WM_SYSCOMMAND:
            if ((wp & 0xFFF0U) == SC_KEYMENU && lp != VK_SPACE) return 0;
            return std::nullopt;
        case WM_INPUT: on_raw_input(reinterpret_cast<HRAWINPUT>(lp)); return std::nullopt;
        case WM_SETCURSOR:
            if (LOWORD(lp) != HTCLIENT) return std::nullopt;
            show_cursor();
            return TRUE;
        case WM_MOUSELEAVE:
            tracking = false;
            hover(Under::nothing);
            return 0;
        case WM_CAPTURECHANGED: captured.reset(); return 0;
        case WM_MOUSEMOVE:
        case WM_LBUTTONDOWN: case WM_LBUTTONUP: case WM_LBUTTONDBLCLK:
        case WM_RBUTTONDOWN: case WM_RBUTTONUP: case WM_RBUTTONDBLCLK:
        case WM_MBUTTONDOWN: case WM_MBUTTONUP: case WM_MBUTTONDBLCLK:
        case WM_XBUTTONDOWN: case WM_XBUTTONUP: case WM_XBUTTONDBLCLK:
        case WM_MOUSEWHEEL: case WM_MOUSEHWHEEL:
            on_mouse(message, wp, lp);
            return message == WM_XBUTTONDOWN || message == WM_XBUTTONUP || message == WM_XBUTTONDBLCLK ? TRUE : 0;
        case WM_QUERYENDSESSION: return TRUE;
        case WM_ENDSESSION:
            if (wp != 0) shutdown();                        // the process may be ended right after this answer
            return 0;
        case WM_CLOSE:
            ShowWindow(window, SW_HIDE);
            shutdown();
            DestroyWindow(window);
            return 0;
        case WM_DESTROY: PostQuitMessage(0); return 0;
        default: return std::nullopt;
        }
    }

    /// Everything the shell started, ended in order. The sound first: nothing may stay muted.
    void shutdown() {
        if (closing) return;
        unlock_pointer(false);
        if (sharing) stop_sharing(false);
        closing = true;
        if (stage) stage->shutdown();
        tv_audio.stop();
        music.reset();
        ticker.stop();
        encoder.stop();
        net.stop();
        for (const auto& [id, job] : timers) KillTimer(window, id);
        timers.clear();
        if (drop_target) { RevokeDragDrop(window); drop_target.Reset(); }
        for (const auto& [name, slot] : slots) drop_browser(*slot);
        slots.clear();
        if (house_composition) house_composition->put_RootVisualTarget(nullptr);
        if (house_controller) house_controller->Close();
        house_drops.reset();
        set_house_pid(0);
        house.reset();
        house_composition.reset();
        house_controller.reset();
        wall_env.reset();
        house_env.reset();
    }

    void toggle_fullscreen() {
        unlock_pointer(true);
        const LONG_PTR style = GetWindowLongPtrW(window, GWL_STYLE);
        if (!fullscreen) {
            MONITORINFO monitor{};
            monitor.cbSize = sizeof monitor;
            placement.length = sizeof placement;
            if (!GetWindowPlacement(window, &placement) || !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor)) return;
            fullscreen = true;
            const RECT& r = monitor.rcMonitor;
            SetWindowLongPtrW(window, GWL_STYLE, style & ~static_cast<LONG_PTR>(WS_OVERLAPPEDWINDOW));
            SetWindowPos(window, HWND_TOP, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
        } else {
            fullscreen = false;
            page_fullscreen = false;
            SetWindowLongPtrW(window, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
            SetWindowPlacement(window, &placement);
            SetWindowPos(window, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
        }
        // The change dropped the lock: take it back once the window has settled.
        const unsigned token = ++fullscreen_token;
        after(300, [this, token] { if (token == fullscreen_token) tell_house("window.houseImmersion?.relock();"); });
    }

    // MARK: composition

    bool compose() {
        if (FAILED(DCompositionCreateDevice2(nullptr, IID_PPV_ARGS(&composer))) || FAILED(composer->CreateTargetForHwnd(window, TRUE, &target))) return false;
        for (Com<IDCompositionVisual2>* visual : {std::addressof(root), std::addressof(backdrop), std::addressof(parked_layer), std::addressof(house_visual),
                                                   std::addressof(docked_layer), std::addressof(splash)}) {
            if (FAILED(composer->CreateVisual(visual->put()))) return false;
        }
        // Every neighbour is named: with no reference, insertAbove means the opposite.
        if (FAILED(root->AddVisual(house_visual.get(), TRUE, nullptr)) || FAILED(root->AddVisual(docked_layer.get(), TRUE, house_visual.get()))
            || FAILED(root->AddVisual(splash.get(), TRUE, docked_layer.get())) || FAILED(root->AddVisual(parked_layer.get(), FALSE, house_visual.get()))
            || FAILED(root->AddVisual(backdrop.get(), FALSE, parked_layer.get())) || FAILED(target->SetRoot(root.get()))) return false;
        make_colours();
        layout();
        return true;
    }
    void commit() const { if (composer) composer->Commit(); }

    /// The two solid colours. The shell looks right without them, so a failure is not an error.
    void make_colours() {
        painter.reset();
        Com<ID3D11DeviceContext> context;
        for (const D3D_DRIVER_TYPE driver : {D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP}) {
            if (SUCCEEDED(D3D11CreateDevice(nullptr, driver, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, painter.put(), nullptr, context.put()))) break;
        }
        const auto dxgi = painter ? painter.try_query<IDXGIDevice>() : nullptr;
        Com<IDCompositionSurfaceFactory> factory;
        if (!dxgi || FAILED(composer->CreateSurfaceFactory(dxgi.get(), &factory))) return;
        const auto paint = [&](std::uint32_t colour, Com<IDCompositionSurface>& surface) {
            Com<IDXGISurface> area;
            POINT at{};
            if (FAILED(factory->CreateSurface(16, 16, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_ALPHA_MODE_PREMULTIPLIED, surface.put()))
                || FAILED(surface->BeginDraw(nullptr, IID_PPV_ARGS(&area), &at))) return;
            if (const auto texture = area.try_query<ID3D11Texture2D>()) {
                std::array<std::uint32_t, 256> pixels{};
                pixels.fill(colour);
                const auto x = static_cast<UINT>(at.x), y = static_cast<UINT>(at.y);
                const D3D11_BOX box{x, y, 0, x + 16, y + 16, 1};
                context->UpdateSubresource(texture.get(), 0, &box, pixels.data(), 64, 0);
            }
            area.reset();
            surface->EndDraw();
        };
        paint(kIndigo, indigo);
        paint(kSkirtColour, skirt_colour);
        backdrop->SetContent(indigo.get());
        if (splash) splash->SetContent(indigo.get());
        for (const auto& [name, slot] : slots) { if (slot->skirt) slot->skirt->SetContent(skirt_colour.get()); }
    }
    /// After a driver update or a crashed GPU the surfaces are gone with their device.
    void check_colours() {
        if (!painter || SUCCEEDED(painter->GetDeviceRemovedReason())) return;
        make_colours();
        commit();
    }
    static void stretch(IDCompositionVisual2* colour, double x, double y, double width, double height) {
        D2D_MATRIX_3X2_F m{};
        m._11 = static_cast<float>(width / 16);
        m._22 = static_cast<float>(height / 16);
        m._31 = static_cast<float>(x);
        m._32 = static_cast<float>(y);
        colour->SetTransform(m);
    }

    /// Everything to the window's size and the screen's scale.
    void layout() {
        if (!composer || minimized) return;
        const SIZE size = client();
        stretch(backdrop.get(), 0, 0, size.cx, size.cy);
        if (splash) stretch(splash.get(), 0, 0, size.cx, size.cy);
        if (house_controller) {
            if (const auto scaled = house_controller.try_query<ICoreWebView2Controller3>()) scaled->put_RasterizationScale(scale());
            house_controller->put_Bounds({0, 0, size.cx, size.cy});
        }
        for (const auto& [name, slot] : slots) arrange(*slot);
        commit();
    }

    /// The page's own frame 0 is painted: fade the cover.
    void lift_splash() {
        if (!splash) return;
        const Com<IDCompositionVisual2> cover = std::exchange(splash, nullptr);
        Com<IDCompositionAnimation> fade;
        Com<IDCompositionEffectGroup> effect;
        if (SUCCEEDED(composer->CreateAnimation(&fade)) && SUCCEEDED(composer->CreateEffectGroup(&effect))) {
            fade->AddCubic(0.0, 1.0f, -1.0f / 0.12f, 0.0f, 0.0f);
            fade->End(0.12, 0.0f);
            effect->SetOpacity(fade.get());
            cover->SetEffect(effect.get());
            commit();
        }
        after(200, [this, cover] { root->RemoveVisual(cover.get()); commit(); });
        if (!docked()) move_focus();
    }

    // MARK: wall slots on the glass

    bool make_visuals(WallSlot& slot) {
        if (slot.container) return true;
        if (FAILED(composer->CreateVisual(&slot.container)) || FAILED(composer->CreateVisual(&slot.skirt)) || FAILED(composer->CreateVisual(&slot.page))
            || FAILED(composer->CreateEffectGroup(&slot.effect)) || FAILED(composer->CreateMatrixTransform3D(&slot.matrix)) || FAILED(composer->CreateRectangleClip(&slot.clip))) {
            slot.container.reset();
            return false;
        }
        slot.effect->SetTransform3D(slot.matrix.get());
        // A tree that names no mode is sampled nearest-neighbour: bent text and edges would crawl as the camera moves.
        slot.container->SetBitmapInterpolationMode(DCOMPOSITION_BITMAP_INTERPOLATION_MODE_LINEAR);
        slot.skirt->SetContent(skirt_colour.get());
        slot.container->AddVisual(slot.page.get(), TRUE, nullptr);
        slot.container->AddVisual(slot.skirt.get(), FALSE, slot.page.get());
        return true;
    }
    void put_in(WallSlot& slot, IDCompositionVisual2* layer) {
        if (slot.layer == layer) return;
        if (slot.layer != nullptr) slot.layer->RemoveVisual(slot.container.get());
        if (layer != nullptr) layer->AddVisual(slot.container.get(), TRUE, nullptr);
        slot.layer = layer;
    }
    static void set_bounds(WallSlot& slot, const RECT& bounds, double scale) {
        if (!slot.controller || (EqualRect(&bounds, &slot.bounds) && slot.scale == scale)) return;
        if (const auto scaled = slot.controller.try_query<ICoreWebView2Controller3>()) scaled->put_RasterizationScale(scale);
        slot.controller->put_Bounds(bounds);
        slot.bounds = bounds;
        slot.scale = scale;
    }

    /// Puts a slot where its state says. The caller commits.
    void arrange(WallSlot& slot) {
        if (!make_visuals(slot)) return;
        const double factor = scale();
        if (slot.controller) slot.controller->put_IsVisible(slot.suspended ? FALSE : TRUE);
        if (slot.suspended) { put_in(slot, nullptr); return; }
        if (slot.parked) {
            const double width = std::round(slot.base_width * factor), height = std::round(slot.base_height * factor);
            set_bounds(slot, {0, 0, static_cast<LONG>(width), static_cast<LONG>(height)}, factor);
            slot.container->SetOffsetX(0.0f);
            slot.container->SetOffsetY(0.0f);
            slot.container->SetClip(static_cast<IDCompositionClip*>(nullptr));
            slot.container->SetEffect(slot.effect.get());
            const double edge = kSkirt * factor;
            slot.skirt->SetContent(skirt_colour.get());
            stretch(slot.skirt.get(), -edge, -edge, width + 2 * edge, height + 2 * edge);
            put_in(slot, parked_layer.get());
            show_quad(slot, slot.shown);
            return;
        }
        // Docked: cut to the window, as the house's own layout is.
        const SIZE size = client();
        RECT r{};
        if (slot.place) {
            const Place& p = *slot.place;
            const double css = size.cy / p.viewport;
            const auto edge = [css](double at, LONG most) { return static_cast<LONG>(std::lround(std::clamp<double>(at * css, 0.0, static_cast<double>(most)))); };
            r = {edge(p.x, size.cx), edge(p.y, size.cy), edge(p.x + p.width, size.cx), edge(p.y + p.height, size.cy)};
        }
        if (IsRectEmpty(&r)) { put_in(slot, nullptr); return; }
        set_bounds(slot, r, factor);
        slot.container->SetEffect(nullptr);
        slot.container->SetOffsetX(static_cast<float>(r.left));
        slot.container->SetOffsetY(static_cast<float>(r.top));
        slot.clip->SetLeft(0.0f);
        slot.clip->SetTop(0.0f);
        slot.clip->SetRight(static_cast<float>(r.right - r.left));
        slot.clip->SetBottom(static_cast<float>(r.bottom - r.top));
        slot.container->SetClip(slot.clip.get());
        slot.skirt->SetContent(nullptr);
        put_in(slot, docked_layer.get());
    }

    /// Bends a parked page onto its wall. Out of sight it stays composed at opacity 0: Chromium throttles hidden pages.
    void show_quad(WallSlot& slot, const std::optional<Quad>& quad) const {
        if (!slot.effect) return;
        std::optional<Matrix4x4> bent;
        if (quad) {
            const double css = client().cy / quad->viewport, factor = scale();
            const auto corner = [&](std::size_t i) { return Point2{quad->at[i] * css, quad->at[i + 1] * css}; };
            bent = solve_homography(std::round(slot.base_width * factor), std::round(slot.base_height * factor), corner(0), corner(2), corner(4), corner(6));
        }
        slot.shown = bent ? quad : std::nullopt;
        if (bent) {
            D3DMATRIX m{};
            static_assert(sizeof m == sizeof bent->m);
            std::memcpy(&m, bent->m, sizeof m);
            slot.matrix->SetMatrix(m);
        }
        slot.effect->SetOpacity(bent ? 1.0f : 0.0f);
    }

    /// The house's cutout for the same camera reaches the glass one frame later than this. So every quad waits for the
    /// first refresh that begins after it came in, one per refresh and in order: the delay is always the same. (Small
    /// steps used to be shown at once and large ones a refresh later, and a refresh could already be on its way when
    /// a quad came in: the page then shook against its frame.) The first quad and turning away happen at once.
    void apply_quad(WallSlot& slot, const std::optional<Quad>& quad) {
        if (!quad || !slot.shown) {
            slot.pending.clear();
            show_quad(slot, quad);
            slot.moved_at = uptime();
            commit();
            return;
        }
        const double now = uptime();
        // Standing still: rounding noise from the renderer is not a movement. Measured from what is on the glass,
        // so a slow drift still gets through.
        if (slot.pending.empty() && now - slot.moved_at > 0.12 && !has_moved(*slot.shown, *quad)) return;
        slot.pending.push_back({*quad, now});
        while (slot.pending.size() > 2) slot.pending.pop_front();       // a stall: catch up, never lag behind
        pace();
    }

    void pace() {
        const Slot slot = active();
        ticker.arm(locked || sharing || (slot && !slot->pending.empty()));
    }
    void on_vsync() {
        const double refreshed = ticker.taken();
        if (closing) return;
        if (const Slot slot = active(); slot && !slot->pending.empty() && slot->pending.front().arrived <= refreshed) {
            const Quad quad = slot->pending.front().quad;
            slot->pending.pop_front();
            if (slot->parked && !slot->suspended) {
                show_quad(*slot, quad);
                slot->moved_at = uptime();
                commit();
            }
        }
        if (locked) flush_pointer();
        if (sharing) share_frame();
        pace();
    }

    // MARK: browsers

    using ReadyEnvironment = std::function<void(ICoreWebView2Environment*)>;
    void create_environment(const wchar_t* folder, const wchar_t* arguments, ReadyEnvironment ready) {
        const auto options = Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
        if (options && arguments != nullptr) options->put_AdditionalBrowserArguments(arguments);
        const std::wstring path = data_folder(folder);
        auto done = [this, life = std::weak_ptr<bool>(alive), ready](HRESULT result, ICoreWebView2Environment* environment) -> HRESULT {
            if (life.expired() || closing) return S_OK;
            ready(SUCCEEDED(result) ? environment : nullptr);
            return S_OK;
        };
        const HRESULT asked = CreateCoreWebView2EnvironmentWithOptions(nullptr, path.empty() ? nullptr : path.c_str(), options.Get(),
                                                                       Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(std::move(done)).Get());
        if (FAILED(asked)) post([ready] { ready(nullptr); });
    }

    using ReadyController = std::function<void(ICoreWebView2CompositionController*)>;
    void create_controller(ICoreWebView2Environment* environment, ReadyController ready) {
        Com<ICoreWebView2Environment3> maker;
        auto done = [this, life = std::weak_ptr<bool>(alive), ready](HRESULT result, ICoreWebView2CompositionController* made) -> HRESULT {
            if (life.expired() || closing) {
                Com<ICoreWebView2Controller> orphan;
                if (made != nullptr && SUCCEEDED(made->QueryInterface(IID_PPV_ARGS(&orphan)))) orphan->Close();
                return S_OK;
            }
            ready(SUCCEEDED(result) ? made : nullptr);
            return S_OK;
        };
        if (environment == nullptr || FAILED(environment->QueryInterface(IID_PPV_ARGS(&maker)))
            || FAILED(maker->CreateCoreWebView2CompositionController(window, Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>(std::move(done)).Get()))) {
            post([ready] { ready(nullptr); });
        }
    }

    /// What both kinds of page have in common.
    void prepare(ICoreWebView2Controller* controller, ICoreWebView2* core, bool is_house) const {
        Com<ICoreWebView2Settings> settings;
        if (SUCCEEDED(core->get_Settings(&settings))) {
            settings->put_AreDevToolsEnabled(FALSE);
            settings->put_AreHostObjectsAllowed(FALSE);
            settings->put_IsStatusBarEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
            settings->put_AreDefaultContextMenusEnabled(is_house ? FALSE : TRUE);
            settings->put_AreDefaultScriptDialogsEnabled(is_house ? TRUE : FALSE);
            if (!is_house) settings->put_IsBuiltInErrorPageEnabled(FALSE);
            if (const auto more = settings.try_query<ICoreWebView2Settings3>()) more->put_AreBrowserAcceleratorKeysEnabled(FALSE);
            if (const auto more = settings.try_query<ICoreWebView2Settings5>()) more->put_IsPinchZoomEnabled(FALSE);
            if (const auto more = settings.try_query<ICoreWebView2Settings6>()) more->put_IsSwipeNavigationEnabled(FALSE);
        }
        Com<ICoreWebView2Controller3> scaled;
        if (SUCCEEDED(controller->QueryInterface(IID_PPV_ARGS(&scaled)))) {
            scaled->put_BoundsMode(COREWEBVIEW2_BOUNDS_MODE_USE_RAW_PIXELS);
            scaled->put_ShouldDetectMonitorScaleChanges(FALSE);
            scaled->put_RasterizationScale(scale());
        }
    }
    void watch_keys(ICoreWebView2Controller* controller) {
        EventRegistrationToken token{};
        controller->add_AcceleratorKeyPressed(Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
            [this](ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_KEY_EVENT_KIND kind{};
                COREWEBVIEW2_PHYSICAL_KEY_STATUS status{};
                UINT key = 0;
                if (FAILED(args->get_KeyEventKind(&kind)) || FAILED(args->get_VirtualKey(&key)) || FAILED(args->get_PhysicalKeyStatus(&status))) return S_OK;
                if (kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN) return S_OK;
                if (on_key(key, status.WasKeyDown != FALSE, status.IsMenuKeyDown != FALSE)) args->put_Handled(TRUE);
                return S_OK;
            }).Get(), &token);
    }

    /// The keys that belong to the shell. True: nobody else gets this one.
    bool on_key(UINT key, bool repeat, bool alt) {
        if (closing) return false;
        if (key == VK_F11 || (key == VK_RETURN && alt)) {
            if (!repeat) post([this] { toggle_fullscreen(); });
            return true;
        }
        if (key == VK_F4 && alt) {
            PostMessageW(window, WM_CLOSE, 0, 0);
            return true;
        }
        if (key != VK_ESCAPE || alt) return false;
        // Mouse-look first: Esc only shows the cursor again. Holding it never goes on to close screens or leave the room.
        if (locked) {
            if (!repeat) unlock_pointer(true, "escape");
            return true;
        }
        if (repeat) return true;
        if (!docked()) return false;
        tell_house(std::string(kDockedEscapeScript));
        return true;
    }

    // MARK: the house

    void create_house() {
        // Keep the host WebSocket/WebRTC alive when the user Alt-Tabs or minimizes during a game.
        create_environment(L"house",
            L"--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows",
            [this](ICoreWebView2Environment* environment) {
            if (environment == nullptr) { house_failed(); return; }
            house_env = environment;
            create_controller(environment, [this](ICoreWebView2CompositionController* made) {
                Com<ICoreWebView2Controller> controller;
                if (made == nullptr || FAILED(made->QueryInterface(IID_PPV_ARGS(&controller))) || FAILED(controller->get_CoreWebView2(&house))) { house_failed(); return; }
                house_composition = made;
                house_controller = controller;
                set_up_house();
            });
        });
    }
    void house_failed() {
        lift_splash();
        MessageBoxW(window, L"无法启动 WebView2。请确认已安装最新的 Microsoft Edge WebView2 运行时，然后重新打开小屋。", L"我的小屋", MB_OK | MB_ICONERROR);
        PostMessageW(window, WM_CLOSE, 0, 0);
    }

    void set_up_house() {
        house_drops = house_composition.try_query<ICoreWebView2CompositionController3>();
        UINT32 hpid = 0;
        if (SUCCEEDED(house->get_BrowserProcessId(&hpid))) set_house_pid(hpid);
        prepare(house_controller.get(), house.get(), true);
        if (const auto painted = house_controller.try_query<ICoreWebView2Controller2>()) painted->put_DefaultBackgroundColor({0, 0, 0, 0});
        house_composition->put_RootVisualTarget(house_visual.get());
        watch_keys(house_controller.get());
        EventRegistrationToken token{};
        house_composition->add_CursorChanged(Callback<ICoreWebView2CursorChangedEventHandler>(
            [this](ICoreWebView2CompositionController* sender, IUnknown*) -> HRESULT {
                sender->get_Cursor(&house_cursor);
                if (hovered == Under::house) show_cursor();
                return S_OK;
            }).Get(), &token);
        house->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                if (!is_house_page(text_of(args, &ICoreWebView2WebMessageReceivedEventArgs::get_Source))) return S_OK;
                const std::string text = text_of(args, &ICoreWebView2WebMessageReceivedEventArgs::get_WebMessageAsJson);
                if (text.size() > 262144) return S_OK;
                if (const auto message = Json::parse(text); message && message->is_object()) on_house(*message);
                return S_OK;
            }).Get(), &token);
        house->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                const std::string url = text_of(args, &ICoreWebView2NavigationStartingEventArgs::get_Uri);
                if (is_house_page(url)) { unlock_pointer(false); return S_OK; }
                args->put_Cancel(TRUE);
                BOOL clicked = FALSE;
                args->get_IsUserInitiated(&clicked);
                if (clicked && is_website(url)) open_outside(url);
                return S_OK;
            }).Get(), &token);
        house->add_FrameNavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                // Local pages, blank frames, and local PDFs, which are shown from a blob: of this same origin.
                const std::string url = text_of(args, &ICoreWebView2NavigationStartingEventArgs::get_Uri);
                const std::string blob = "blob:http://127.0.0.1:" + std::to_string(server.port()) + "/";
                if (!is_house_page(url) && url != "about:blank" && url != "about:srcdoc" && !url.starts_with(blob)) args->put_Cancel(TRUE);
                return S_OK;
            }).Get(), &token);
        house->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                args->put_Handled(TRUE);
                const std::string url = text_of(args, &ICoreWebView2NewWindowRequestedEventArgs::get_Uri);
                if (is_website(url)) open_outside(url);
                return S_OK;
            }).Get(), &token);
        house->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_PERMISSION_KIND kind = COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION;
                args->get_PermissionKind(&kind);
                const auto from = parse_address(text_of(args, &ICoreWebView2PermissionRequestedEventArgs::get_Uri));
                const bool ours = from && from->scheme == "http" && from->host == "127.0.0.1" && from->port == server.port();
                // The house's own film files, sounds and exports: as in any browser.
                if (ours && (kind == COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY || kind == COREWEBVIEW2_PERMISSION_KIND_FILE_READ_WRITE
                             || kind == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS)) return S_OK;
                args->put_State(ours && kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE ? COREWEBVIEW2_PERMISSION_STATE_ALLOW : COREWEBVIEW2_PERMISSION_STATE_DENY);
                return S_OK;
            }).Get(), &token);
        house->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs*) -> HRESULT {
                after(500, [this] { lift_splash(); });      // the page's own splashPainted should be first
                return S_OK;
            }).Get(), &token);
        house->add_ContainsFullScreenElementChanged(Callback<ICoreWebView2ContainsFullScreenElementChangedEventHandler>(
            [this](ICoreWebView2* sender, IUnknown*) -> HRESULT {
                BOOL wanted = FALSE;
                sender->get_ContainsFullScreenElement(&wanted);
                post([this, wanted] {
                    if (wanted && !fullscreen) { toggle_fullscreen(); page_fullscreen = fullscreen; }
                    else if (!wanted && fullscreen && page_fullscreen) toggle_fullscreen();
                });
                return S_OK;
            }).Get(), &token);
        house->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                if (FAILED(args->get_ProcessFailedKind(&kind))) return S_OK;
                if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) post([this] { house_died(true); });
                else if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) post([this] { house_died(false); });
                return S_OK;
            }).Get(), &token);

        layout();
        house_controller->put_IsVisible(minimized ? FALSE : TRUE);
        // window.houseDesktop must be there before the first script of the first page.
        const std::string bridge = make_house_bridge_script(server.tv_token(), is_process_loopback_supported());
        const HRESULT added = house->AddScriptToExecuteOnDocumentCreated(widen(bridge).c_str(), Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
            [this, life = std::weak_ptr<bool>(alive)](HRESULT, LPCWSTR) -> HRESULT {
                if (!life.expired() && !closing && house) house->Navigate(house_address().c_str());
                return S_OK;
            }).Get());
        if (FAILED(added)) house->Navigate(house_address().c_str());
        move_focus();
    }
    [[nodiscard]] std::wstring house_address() const { return L"http://127.0.0.1:" + std::to_wstring(server.port()) + L"/arcade/"; }

    /// A dead renderer needs a reload, a dead browser a new one. Not for ever, though.
    void house_died(bool browser) {
        const double now = uptime();
        house_deaths = now - house_died_at > 60 ? 1 : house_deaths + 1;
        house_died_at = now;
        unlock_pointer(false);
        close_all_slots();
        if (sharing) stop_sharing(false);
        if (house_deaths > 3) { house_failed(); return; }
        if (!browser) { if (house) house->Reload(); return; }
        house_drops.reset();
        set_house_pid(0);
        house.reset();
        house_composition.reset();
        if (house_controller) house_controller->Close();
        house_controller.reset();
        house_env.reset();
        create_house();
    }

    // MARK: what the house asks for

    void on_house(const Json& data) {
        const std::string& action = data.get("action").as_string();
        if (action == "splashPainted") { lift_splash(); return; }
        if (action == "startTvShare") { start_sharing(tv_width_of(data)); return; }
        if (action == "stopTvShare") { stop_sharing(false); return; }
        if (action == "tvQuality") { tv_width = tv_width_of(data); return; }
        if (action == "lockPointer") { lock_pointer(number(data.get("id")).value_or(0), data.get("game").as_bool()); return; }
        if (action == "unlockPointer") { unlock_pointer(false); return; }
        if (action == "keepAlive") {
            const bool active = data.get("active").as_bool();
            SetThreadExecutionState(active ? (ES_CONTINUOUS | ES_SYSTEM_REQUIRED) : ES_CONTINUOUS);
            return;
        }
        if (action == "stereo") { music->command(data.get("app").is_string() ? data.get("app").as_string() : "music", data.get("cmd").is_string() ? data.get("cmd").as_string() : "status", number(data.get("value"))); return; }
        if (action == "audioStage") { on_audio_stage(data); return; }
        if (action == "reading") return;                    // Apple Books: nothing to open on Windows
        if (action == "open") unlock_pointer(true);         // a docked page needs the real cursor

        static constexpr std::array<std::string_view, 4> owners{"stereo", "cinema", "webroom", "study"};
        const std::string& named = data.get("owner").as_string();
        const std::string owner = std::find(owners.begin(), owners.end(), named) != owners.end() ? named : "webroom";
        const auto found = slots.find(owner);
        Slot slot = found == slots.end() ? nullptr : found->second;
        if (action == "close") {
            if (slot) close_slot(slot);
            return;
        }
        // "The player left this room": hold the page where it is, without taking the wall from anyone.
        if (action == "park" && data.get("suspend").as_bool()) {
            if (slot) suspend(*slot);
            sync_audio();
            return;
        }
        // Only opening, or coming back to a page that exists, puts an owner on the wall.
        const bool existed = slot && (slot->controller || slot->creating);
        if (action == "open" || ((action == "park" || action == "navigate") && slot)) slot = activate(owner);
        if (!slot) return;
        const bool fill = data.get("fillVideo").as_bool();
        if (action == "fill") { fill_wall(*slot, fill); return; }
        if (owner != active_owner) return;
        if (action == "park") { park(slot, data); return; }
        if (action == "quad") {
            if (slot->parked && !slot->suspended) apply_quad(*slot, read_quad(data.get("quad")));
            return;
        }
        if (action == "open") {
            slot->parked = false;
            ++slot->park_token;
            slot->shown.reset();
            slot->pending.clear();
            set_suspended(*slot, false);
            fill_wall(*slot, fill);
        }
        const Json& rect = data.get("rect");
        if (rect.is_object() && slot->docked()) slot->place = read_place(rect);
        if (action == "open" || (rect.is_object() && slot->docked())) {
            arrange(*slot);
            commit();
        }
        if (action == "open") { ensure_browser(slot); move_focus(); }
        if (action == "open" || action == "navigate") {
            go(slot, data, action == "open", existed);
            sync_audio();
        } else if (action == "key") {
            const std::string& key = data.get("key").as_string();
            if (const auto code = wall_key_code(key)) run_script(slot->core.get(), make_wall_key_script(key, *code));
        } else if (action == "back" || action == "forward") {
            leave_page(*slot);
            if (slot->core) { if (action == "back") slot->core->GoBack(); else slot->core->GoForward(); }
        } else if (action == "reload") {
            const std::string again = slot->command_url;
            if (!slot->error.empty() && !again.empty()) { load(slot, again); return; }
            leave_page(*slot);
            if (slot->core) slot->core->Reload();
        } else if (action == "syncMedia") {
            run_script(slot->core.get(), make_sync_media_script(data.get("func").as_string(), number(data.get("value")).value_or(0)));
        } else if (action == "syncStereo") {
            if (!in_domain(host_of(page_url(*slot)), "163.com")) return;
            run_script(slot->core.get(), make_sync_stereo_script(data.get("songId").as_string(), data.get("playing").as_bool(),
                                                                 number(data.get("pos")).value_or(0), number(data.get("dur")).value_or(0)));
        }
    }

    // MARK: wall slots

    /// Makes `owner` the screen on the wall. The previous one is held, never destroyed.
    Slot activate(const std::string& owner) {
        if (owner != active_owner) {
            if (const Slot before = active()) {
                if (sharing) tap_tv(*before, false);
                suspend(*before);
            }
            active_owner = owner;
        }
        Slot& slot = slots[owner];
        if (!slot) slot = std::make_shared<WallSlot>(owner);
        if (sharing) tap_tv(*slot, true);
        return slot;
    }

    /// Holds or releases every sound and video of a page. They resume where they stopped.
    void set_suspended(WallSlot& slot, bool hold) const {
        if (slot.suspended == hold) return;
        slot.suspended = hold;
        run_script(slot.core.get(), media_script(hold ? "window.__houseHeld = live; live.forEach(v => v.pause());"
                                                      : "(window.__houseHeld || []).forEach(v => { if (v.isConnected) v.play().catch(() => {}); }); window.__houseHeld = [];"));
        mute(slot);
    }
    static void mute(const WallSlot& slot) {
        if (const auto sound = slot.core ? slot.core.try_query<ICoreWebView2_8>() : nullptr) sound->put_IsMuted(slot.suspended ? TRUE : FALSE);
    }
    void suspend(WallSlot& slot) {
        slot.parked = true;
        ++slot.park_token;
        slot.shown.reset();
        slot.pending.clear();
        set_suspended(slot, true);
        arrange(slot);
        commit();
        move_focus();
    }

    void park(const Slot& slot, const Json& data) {
        const double width = number(data.get("baseWidth")).value_or(0), height = number(data.get("baseHeight")).value_or(0);
        // An upper limit too: the page is a real surface of this size.
        const bool sized = width >= 320 && height >= 200 && width <= 4096 && height <= 4096;
        slot->base_width = sized ? width : 1120;
        slot->base_height = sized ? height : 560;
        slot->parked = true;
        slot->keep_audio = data.get("keepAudio").as_bool();
        slot->pending.clear();
        set_suspended(*slot, false);
        sync_audio();
        const unsigned token = ++slot->park_token;
        fill_wall(*slot, data.get("fillVideo").as_bool());
        if (slot->keep_audio) {
            // Some players pause when their page changes size: start what was playing again, for this parking only.
            run_script(slot->core.get(), media_script("window.__houseParkGuard = { token: " + std::to_string(token) + ", videos: live };"));
            for (const UINT delay : {80U, 260U}) {
                after(delay, [weak = std::weak_ptr<WallSlot>(slot), token] {
                    const Slot mine = weak.lock();
                    if (!mine || !mine->parked || !mine->keep_audio || mine->suspended || mine->park_token != token) return;
                    run_script(mine->core.get(), "(() => { const g = window.__houseParkGuard; if (!g || g.token !== " + std::to_string(token)
                               + ") return; g.videos.forEach(v => { if (v.paused && !v.ended) v.play().catch(() => {}); }); })();");
                });
            }
        } else {
            run_script(slot->core.get(), media_script("live.forEach(v => v.pause());"));
        }
        slot->shown = read_quad(data.get("quad"));
        arrange(*slot);
        commit();
        move_focus();
        pace();
    }

    void fill_wall(WallSlot& slot, bool on) const {
        slot.fill = on;
        if (slot.core) run_script(slot.core.get(), make_wall_fill_script(on, slot.parked));
    }

    void close_slot(const Slot& slot) {
        const bool on_wall = slot->owner == active_owner;
        // The TV is the screen: no screen, no Shared TV.
        if (on_wall && sharing) stop_sharing(true);
        slots.erase(slot->owner);
        if (on_wall && hovered == Under::wall) hovered = Under::nothing;
        if (on_wall && captured == Under::wall) ReleaseCapture();
        drop_browser(*slot);
        if (slot->container) put_in(*slot, nullptr);
        commit();
        sync_audio();
        if (on_wall) move_focus();
        pace();
    }
    void close_all_slots() {
        while (!slots.empty()) close_slot(Slot(slots.begin()->second));
    }
    static void drop_browser(WallSlot& slot) {
        if (slot.composition) slot.composition->put_RootVisualTarget(nullptr);
        if (slot.controller) slot.controller->Close();
        slot.core.reset();
        slot.composition.reset();
        slot.controller.reset();
        slot.bounds = {};
        slot.scale = 0;
        slot.creating = slot.loading = false;
    }

    static void clear_media(WallSlot& slot) {
        slot.media.reset();
        slot.media_at = slot.media_sent_at = 0;
    }
    static void leave_page(WallSlot& slot) {
        clear_media(slot);
        slot.error.clear();
        slot.command_url.clear();
    }
    void load(const Slot& slot, const std::string& url) {
        leave_page(*slot);
        slot->command_url = url;
        if (slot->core) {
            if (FAILED(slot->core->Navigate(widen(url).c_str()))) refuse(*slot);
        } else {
            ensure_browser(slot);                           // it goes there as soon as it exists
        }
        send_state(*slot);
    }
    static void refuse(WallSlot& slot) {
        slot.error = "此网址无法在网络房打开";
        slot.command_url.clear();
    }
    /// The url part of 'open' and 'navigate'.
    void go(const Slot& slot, const Json& data, bool opening, bool existed) {
        slot->private_requested = data.get("private").as_bool();
        if (slot->private_requested) {
            slot->is_private = true;
            if (sharing) stop_sharing(true);
        }
        const std::string& url = data.get("url").as_string();
        if (url.empty()) { if (opening) send_state(*slot); return; }
        if (!is_website(url)) {
            refuse(*slot);
            send_state(*slot);
            return;
        }
        const std::string page = page_url(*slot), host = host_of(page);
        const bool same_music = !host.empty() && host == host_of(url) && in_domain(host, "music.163.com");
        if (opening && existed && (page == url || slot->command_url == url || (data.get("resume").as_bool() && !page.empty()) || same_music)) {
            slot->is_private = slot->private_requested;
            send_state(*slot);
        } else {
            load(slot, url);                                // a private page stays private until the next one has replaced it
        }
    }

    void send_state(const WallSlot& slot) const {
        BOOL back = FALSE, forward = FALSE;
        if (slot.core) { slot.core->get_CanGoBack(&back); slot.core->get_CanGoForward(&forward); }
        Json state = Json::object({{"url", slot.command_url.empty() ? page_url(slot) : slot.command_url},
                                   {"title", text_of(slot.core.get(), &ICoreWebView2::get_DocumentTitle)},
                                   {"loading", slot.loading || (!slot.core && slot.error.empty() && !slot.command_url.empty())},
                                   {"canGoBack", back != FALSE}, {"canGoForward", forward != FALSE}, {"error", slot.error}, {"owner", slot.owner}});
        if (slot.media) state.set("media", *slot.media);
        const std::string json = state.dump();
        if (json.empty()) return;
        tell_house("((state) => { ({ webroom: window.houseWebRoom, cinema: window.houseCinema, stereo: window.houseStereo, study: window.houseStudy })[state.owner]?.nativeState?.(state); })(" + json + ");");
    }

    // MARK: a wall page's browser

    void ensure_browser(const Slot& slot) {
        if (slot->controller || slot->creating) return;
        slot->creating = true;
        if (wall_env) { create_page(slot); return; }
        if (std::exchange(wall_env_asked, true)) return;
        create_environment(L"wall", L"--autoplay-policy=no-user-gesture-required", [this](ICoreWebView2Environment* environment) {
            wall_env_asked = false;
            wall_env = environment;
            const auto waiting = slots;
            for (const auto& [name, each] : waiting) {
                if (!each->creating || each->controller) continue;
                if (environment != nullptr) create_page(each); else page_failed(*each);
            }
        });
    }
    void page_failed(WallSlot& slot) const {
        slot.creating = false;
        slot.error = "无法启动网页引擎 · 请重新加载";
        send_state(slot);
    }
    void create_page(const Slot& slot) {
        create_controller(wall_env.get(), [this, weak = std::weak_ptr<WallSlot>(slot)](ICoreWebView2CompositionController* made) {
            const Slot mine = weak.lock();
            Com<ICoreWebView2Controller> controller;
            if (made != nullptr) made->QueryInterface(IID_PPV_ARGS(&controller));
            const auto found = mine ? slots.find(mine->owner) : slots.end();
            if (found == slots.end() || found->second != mine || !mine->creating || mine->controller) {
                if (controller) controller->Close();        // closed again while it was being made
                return;
            }
            if (!controller || FAILED(controller->get_CoreWebView2(&mine->core)) || !make_visuals(*mine)) { page_failed(*mine); return; }
            mine->creating = false;
            mine->controller = controller;
            mine->composition = made;
            set_up_page(mine);
        });
    }

    void set_up_page(const Slot& slot) {
        ICoreWebView2* const core = slot->core.get();
        const std::weak_ptr<WallSlot> weak = slot;
        prepare(slot->controller.get(), core, false);
        slot->composition->put_RootVisualTarget(slot->page.get());
        watch_keys(slot->controller.get());
        UINT32 pid = 0;
        if (SUCCEEDED(core->get_BrowserProcessId(&pid))) set_wall_pid(pid);
        EventRegistrationToken token{};

        slot->composition->add_CursorChanged(Callback<ICoreWebView2CursorChangedEventHandler>(
            [this, weak](ICoreWebView2CompositionController* sender, IUnknown*) -> HRESULT {
                const Slot mine = weak.lock();
                if (!mine) return S_OK;
                sender->get_Cursor(&mine->cursor);
                if (hovered == Under::wall && mine == docked()) show_cursor();
                return S_OK;
            }).Get(), &token);
        core->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                const Slot mine = weak.lock();
                if (!mine) return S_OK;
                // Only what the page itself says, and only while it is the page.
                const std::string source = text_of(args, &ICoreWebView2WebMessageReceivedEventArgs::get_Source), host = host_of(source);
                if (!is_website(source) || host != host_of(page_url(*mine))) return S_OK;
                const std::string text = text_of(args, &ICoreWebView2WebMessageReceivedEventArgs::get_WebMessageAsJson);
                if (text.size() > 262144) return S_OK;
                const auto message = Json::parse(text);
                if (!message || !message->is_object()) return S_OK;
                const std::string& kind = message->get("__houseMsg").as_string();
                if (kind == "media") on_media(*mine, *message, host);
                else if (kind == "stereoMeta") on_stereo_meta(mine, *message, host);
                else if (kind == "tvAudio") on_tv_audio(mine, *message);
                return S_OK;
            }).Get(), &token);
        core->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                const Slot mine = weak.lock();
                if (!mine || !is_website(text_of(args, &ICoreWebView2NavigationStartingEventArgs::get_Uri))) { args->put_Cancel(TRUE); return S_OK; }
                mine->loading = true;
                mine->error.clear();
                clear_media(*mine);
                send_state(*mine);
                return S_OK;
            }).Get(), &token);
        core->add_FrameNavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                const std::string url = ascii_lower(text_of(args, &ICoreWebView2NavigationStartingEventArgs::get_Uri));
                if (is_house_url(url) || url.starts_with("file:")) args->put_Cancel(TRUE);
                return S_OK;
            }).Get(), &token);
        core->add_ContentLoading(Callback<ICoreWebView2ContentLoadingEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2ContentLoadingEventArgs*) -> HRESULT {
                const Slot mine = weak.lock();
                if (!mine) return S_OK;
                mine->is_private = mine->private_requested; // the new page has replaced the old one
                mine->command_url.clear();
                mine->stereo_meta = Json::object();
                send_state(*mine);
                sync_audio();
                return S_OK;
            }).Get(), &token);
        core->add_SourceChanged(Callback<ICoreWebView2SourceChangedEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2SourceChangedEventArgs*) -> HRESULT {
                // Video sites change films without leaving the page.
                if (const Slot mine = weak.lock()) { mine->last_url = page_url(*mine); clear_media(*mine); send_state(*mine); }
                return S_OK;
            }).Get(), &token);
        core->add_HistoryChanged(Callback<ICoreWebView2HistoryChangedEventHandler>(
            [this, weak](ICoreWebView2*, IUnknown*) -> HRESULT { if (const Slot mine = weak.lock()) send_state(*mine); return S_OK; }).Get(), &token);
        core->add_DocumentTitleChanged(Callback<ICoreWebView2DocumentTitleChangedEventHandler>(
            [this, weak](ICoreWebView2*, IUnknown*) -> HRESULT { if (const Slot mine = weak.lock()) send_state(*mine); return S_OK; }).Get(), &token);
        core->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
                const Slot mine = weak.lock();
                if (mine) on_page_loaded(*mine, args);
                return S_OK;
            }).Get(), &token);
        core->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                args->put_Handled(TRUE);                    // never a second window: a link opens in this one, a pop-up nowhere
                BOOL clicked = FALSE;
                args->get_IsUserInitiated(&clicked);
                const std::string url = text_of(args, &ICoreWebView2NewWindowRequestedEventArgs::get_Uri);
                if (!clicked || !is_website(url)) return S_OK;
                post([this, weak, url] { if (const Slot mine = weak.lock(); mine && mine->core) load(mine, url); });
                return S_OK;
            }).Get(), &token);
        core->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_PERMISSION_KIND kind = COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION;
                args->get_PermissionKind(&kind);
                if (kind != COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY) args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
                return S_OK;
            }).Get(), &token);
        core->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this, weak](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                if (FAILED(args->get_ProcessFailedKind(&kind))) return S_OK;
                const bool browser = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
                if (browser || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
                    post([this, weak, browser] { if (const Slot mine = weak.lock()) page_died(*mine, browser); });
                }
                return S_OK;
            }).Get(), &token);
        if (const auto downloads = slot->core.try_query<ICoreWebView2_4>()) {
            downloads->add_DownloadStarting(Callback<ICoreWebView2DownloadStartingEventHandler>(
                [](ICoreWebView2*, ICoreWebView2DownloadStartingEventArgs* args) -> HRESULT {
                    args->put_Cancel(TRUE);                 // a wall shows pages, it does not save files
                    args->put_Handled(TRUE);
                    return S_OK;
                }).Get(), &token);
        }

        mute(*slot);
        arrange(*slot);
        commit();
        if (slot == docked()) move_focus();
        sync_audio();
        // The two reporters first, then the page: scripts are only in documents that come after them.
        core->AddScriptToExecuteOnDocumentCreated(widen(kMediaReporterScript).c_str(), nullptr);
        const HRESULT added = core->AddScriptToExecuteOnDocumentCreated(widen(kTvAudioTapScript).c_str(), Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
            [this, life = std::weak_ptr<bool>(alive), weak](HRESULT, LPCWSTR) -> HRESULT {
                const Slot mine = weak.lock();
                if (!life.expired() && !closing && mine) first_page(*mine);
                return S_OK;
            }).Get());
        if (FAILED(added)) first_page(*slot);
    }
    void first_page(WallSlot& slot) const {
        if (!slot.core || slot.command_url.empty()) return;
        if (FAILED(slot.core->Navigate(widen(slot.command_url).c_str()))) { refuse(slot); send_state(slot); }
    }

    void on_page_loaded(WallSlot& slot, ICoreWebView2NavigationCompletedEventArgs* args) {
        slot.loading = false;
        BOOL success = FALSE;
        COREWEBVIEW2_WEB_ERROR_STATUS status = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
        args->get_IsSuccess(&success);
        args->get_WebErrorStatus(&status);
        // Not errors: a page that was left before it was there, and a site's own 404 page (an unknown status).
        if (!success && status != COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN && status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED
            && status != COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED) {
            slot.error = describe(status);
            if (slot.command_url.empty()) slot.command_url = page_url(slot);    // what 'reload' tries again
        }
        send_state(slot);
        if (slot.fill || in_domain(host_of(page_url(slot)), "music.163.com")) fill_wall(slot, slot.fill);
        // A new document has a fresh, sleeping tap.
        if (sharing && slot.owner == active_owner) tap_tv(slot, true);
    }

    void page_died(WallSlot& slot, bool browser) {
        if (!slot.controller) return;                       // a neighbour has reported the same end already
        if (browser) {
            // All walls share this browser.
            for (const auto& [name, each] : slots) { if (each->controller) drop_browser(*each); }
            wall_env.reset();
            set_wall_pid(0);
        }
        for (const auto& [name, each] : slots) {
            if (browser ? each->controller != nullptr || each->creating : each.get() != &slot) continue;
            clear_media(*each);
            each->loading = false;
            each->error = "页面进程已结束 · 请重新加载";
            if (browser && each->command_url.empty()) each->command_url = each->last_url;
            send_state(*each);
        }
        sync_audio();
    }
    void set_wall_pid(DWORD pid) {
        if (wall_pid == pid) return;
        wall_pid = pid;
        if (pid && is_process_loopback_supported() && read_setting(L"Muted-web")) ensure_stage();
        if (stage) stage->set_browser_pid(pid);
    }
    void set_house_pid(DWORD pid) {
        if (house_pid == pid) return;
        house_pid = pid;
        if (stage) stage->set_house_pid(pid);
    }
    void ensure_stage() {
        if (stage) return;
        stage = std::make_unique<WasapiWallAudioStage>(
            [this](const std::string& state, const std::string& detail) {
                post([this, state, detail] { tell_house("window.houseAudioStage?.onNativeTap", Json::object({{"type", "audioStageTap"}, {"state", state}, {"detail", detail}})); });
            },
            [this](const std::array<float, 7>& levels) {
                Json list = Json::array();
                for (const float level : levels) list.push_back(static_cast<double>(level));
                post([this, list] { tell_house("window.houseAudioStage?.onNativeTap", Json::object({{"type", "audioStageLevels"}, {"levels", list}})); });
            });
        stage->set_browser_pid(wall_pid);
        stage->set_house_pid(house_pid);
    }

    // MARK: what a wall page says

    void on_media(WallSlot& slot, const Json& body, const std::string& host) {
        const auto t = number(body.get("t")), raw_rate = number(body.get("rate"));
        if (!t || *t < 0 || *t >= 1e7 || !raw_rate || !body.get("paused").is_bool()) return;
        const Json& vid = body.get("vid");
        if (body.has("vid") && (!in_domain(host, "douyin.com") || !all_digits(vid.as_string(), 15, 22))) return;
        const bool paused = body.get("paused").as_bool();
        const double rate = std::clamp<double>(*raw_rate, 0.5, 2.0), now = uptime();
        bool urgent = true;
        if (slot.media) {
            const Json& old = *slot.media;
            const bool was_paused = old.get("paused").as_bool();
            const double old_rate = old.get("rate").as_double();
            const double expected = old.get("t").as_double() + (was_paused ? 0 : (now - slot.media_at) * old_rate);
            urgent = was_paused != paused || std::abs(old_rate - rate) > 1e-9 || std::abs(*t - expected) > 1 || old.get("vid").as_string() != vid.as_string();
        }
        Json media = Json::object({{"t", std::round(*t * 100) / 100}, {"paused", paused}, {"rate", rate}});
        if (vid.is_string()) media.set("vid", vid);
        slot.media = std::move(media);
        slot.media_at = now;
        if (urgent) sync_audio();
        // Pause, play, seek and speed go out at once; steady playback every 1.5 s at most.
        if (urgent || now - slot.media_sent_at >= 1.4) {
            slot.media_sent_at = now;
            send_state(slot);
        }
    }

    void on_stereo_meta(const Slot& slot, const Json& body, const std::string& host) {
        if (!in_domain(host, "163.com")) return;
        const auto text = [&body](const char* key, std::size_t limit) { return clip_text(body.get(key).as_string(), limit); };
        Json lyrics = Json::array();
        for (const Json& line : body.get("lyrics").as_array()) {
            if (lyrics.size() >= 160) break;
            if (line.is_string()) lyrics.push_back(clip_text(line.as_string(), 200));
        }
        constexpr std::string_view song = "https://music.163.com/#/song?id=";
        const std::string cover = text("coverUrl", 512), song_url = text("songUrl", 120);
        const bool good_song = song_url.starts_with(song) && all_digits(std::string_view(song_url).substr(song.size()), 1, 16);
        const bool playing = body.get("playing").as_bool(), was_playing = slot->stereo_meta.get("playing").as_bool();
        Json payload = Json::object({{"title", text("title", 120)}, {"artist", text("artist", 120)}, {"playing", playing}, {"time", text("time", 40)}, {"lyrics", lyrics},
                                     {"activeIdx", std::clamp<double>(std::trunc(number(body.get("activeIdx")).value_or(-1)), -1, 100000)},
                                     {"coverUrl", cover}, {"songUrl", good_song ? song_url : std::string()}});
        if (!cover.empty() && cover == slot->cover_url && !slot->cover_data_url.empty()) payload.set("coverDataUrl", slot->cover_data_url);
        slot->stereo_meta = payload;
        if (playing != was_playing) sync_audio();
        tell_house("window.houseStereo?.onWebVinylState", payload);

        if (cover.empty() || cover == slot->cover_url || cover == slot->fetching_cover) return;
        const auto address = parse_address(cover);
        if (!address || address->scheme != "https" || !(in_domain(address->host, "126.net") || in_domain(address->host, "163.com"))) return;
        slot->fetching_cover = cover;
        net.post([this, weak = std::weak_ptr<WallSlot>(slot), cover] {
            post([this, weak, cover, picture = fetch_image(cover)] {
                const Slot mine = weak.lock();
                if (!mine) return;
                if (mine->fetching_cover == cover) mine->fetching_cover.clear();
                if (picture.empty()) return;
                mine->cover_url = cover;
                mine->cover_data_url = picture;
                if (mine->stereo_meta.get("coverUrl").as_string() != cover) return;
                mine->stereo_meta.set("coverDataUrl", picture);
                tell_house("window.houseStereo?.onWebVinylState", mine->stereo_meta);
            });
        });
    }

    void on_tv_audio(const Slot& slot, const Json& body) {
        const auto rate = number(body.get("sr"));
        const std::string& pcm = body.get("pcm").as_string();
        if (!sharing || tv_native || slot != active() || slot->is_private || !rate || *rate < 8000 || *rate > 96000 || *rate != std::round(*rate) || pcm.size() > 65536) return;
        const auto bytes = base64_decode(pcm);
        if (bytes.size() >= 4 && bytes.size() % 4 == 0) server.send_tv_audio(bytes, static_cast<std::uint32_t>(*rate));
    }

    // MARK: sound

    void on_music(const Json& status) {
        const std::string& state = status.get("state").as_string();
        std::string& known = native_states[status.get("app").as_string()];
        tell_house("window.houseStereo?.onNativeStatus", status);
        if (known == state) return;
        known = state;
        sync_audio();
    }

    void on_audio_stage(const Json& data) {
        const std::string& mode = data.get("mode").as_string();
        const std::string& preset = data.get("preset").as_string();
        stage_request.reset();
        if (data.get("webTapEnabled").as_bool() && data.get("webTapActive").as_bool() && WallStageRequest::is_mode(mode) && WallStageRequest::is_preset(preset)) {
            WallStageRequest request;
            const auto near_by = [&data](const char* key, double limit) { return std::clamp<double>(number(data.get(key)).value_or(0), -limit, limit); };
            request.mode = mode;
            request.preset = preset;
            if (const std::string& v = data.get("device").as_string(); WallStageRequest::is_device(v)) request.device = v;
            if (const std::string& v = data.get("depth").as_string(); WallStageRequest::is_depth(v)) request.depth = v;
            if (const std::string& v = data.get("tapSource").as_string(); WallStageRequest::is_source(v)) request.source = v;
            request.hall = data.get("room").as_string() == "hall";
            request.yaw = near_by("listenerYaw", 7);
            request.x = near_by("listenerX", 60);
            request.z = near_by("listenerZ", 60);
            request.meters = data.get("meters").as_bool();
            stage_request = request;
        }
        sync_audio();
    }

    /// The one place that decides whose sound goes where. The stage: a wall page that is up (or parked with its sound
    /// on), never the private study; a music app while it runs; neither while Shared TV needs the original sound.
    void sync_audio() {
        if (closing) return;
        sync_tv_audio();
        const Slot slot = active();
        bool sounding = stage_request && !sharing && is_process_loopback_supported();
        const bool web = stage_request && stage_request->source == "web";
        if (sounding) {
            sounding = web ? slot && slot->controller && !slot->is_private && !slot->suspended && !(slot->parked && !slot->keep_audio)
                           : find_music_app(stage_request->source) != 0;
        }
        if (!sounding) {
            if (stage) stage->stop();
            return;
        }
        ensure_stage();
        WallStageRequest request = *stage_request;
        request.playing = web ? (slot->media && !slot->media->get("paused").as_bool(true)) || slot->stereo_meta.get("playing").as_bool()
                              : native_states[request.source] == "playing";
        stage->run(request);
    }

    // MARK: Shared TV

    static UINT tv_width_of(const Json& data) { return number(data.get("width")).value_or(1280) >= 1280 ? 1280 : 960; }

    void start_sharing(UINT width) {
        tv_width = width;
        ++tv_generation;
        sharing = true;
        snapshot_busy = encoding = false;
        next_frame = 0;
        tv_audio_pid = 0;
        sync_audio();                                       // guests get the page's own sound
        if (const Slot slot = active()) tap_tv(*slot, true);
        pace();
    }
    void stop_sharing(bool tell) {
        if (!sharing) return;
        sharing = false;
        ++tv_generation;
        snapshot_busy = encoding = false;
        if (const Slot slot = active()) tap_tv(*slot, false);
        sync_audio();
        pace();
        server.close_tv_client();
        if (tell) tell_house("window.dispatchEvent(new Event('house:tv-native-stopped'));");
    }
    static void tap_tv(const WallSlot& slot, bool on) { run_script(slot.core.get(), on ? "window.__houseTvTap?.(true);" : "window.__houseTvTap?.(false);"); }

    /// Windows' own capture of the wall's browser. Where it cannot work, the tap inside the page is the fallback.
    void sync_tv_audio() {
        const Slot slot = active();
        const DWORD pid = sharing && slot && slot->controller && !slot->is_private ? wall_pid : 0;
        if (pid == tv_audio_pid) return;
        tv_audio.stop();
        tv_native = false;
        tv_audio_pid = pid;
        if (pid == 0) return;
        tv_audio.start(pid, [this](const std::vector<std::uint8_t>& pcm, std::uint32_t rate) { server.send_tv_audio(pcm, rate); },
            [this, generation = tv_generation](bool ok) {
                post([this, generation, ok] {
                    if (!sharing || generation != tv_generation) return;
                    tv_native = ok;
                    if (ok || std::exchange(tv_denied_told, true)) return;
                    tell_house("window.dispatchEvent(new CustomEvent('house:tv-audio-status', { detail: 'denied' }));");
                });
            });
    }

    /// One picture of the page, 24 times a second at most, and never two at once.
    void share_frame() {
        const double now = uptime();
        const Slot slot = active();
        if (now < next_frame || !slot || !slot->core || slot->is_private || slot->suspended) return;
        if (snapshot_busy && now - snapshot_at < 2) return;     // one that never answers must not freeze the TV
        next_frame = std::max<double>(next_frame + 1.0 / 24, now);
        Com<IStream> stream;
        if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &stream))) return;
        const unsigned generation = tv_generation, id = ++snapshot_id;
        snapshot_busy = true;
        snapshot_at = now;
        const HRESULT asked = slot->core->CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, stream.get(), Callback<ICoreWebView2CapturePreviewCompletedHandler>(
            [this, life = std::weak_ptr<bool>(alive), weak = std::weak_ptr<WallSlot>(slot), stream, generation, id](HRESULT result) -> HRESULT {
                if (life.expired() || closing || generation != tv_generation) return S_OK;
                if (id == snapshot_id) snapshot_busy = false;
                const Slot mine = weak.lock();
                if (FAILED(result) || !sharing || encoding || !mine || mine->is_private) return S_OK;
                encode(stream, generation);
                return S_OK;
            }).Get());
        if (FAILED(asked)) snapshot_busy = false;
    }
    void encode(const Com<IStream>& stream, unsigned generation) {
        STATSTG info{};
        if (FAILED(stream->Stat(&info, STATFLAG_NONAME)) || info.cbSize.QuadPart == 0 || info.cbSize.QuadPart > (ULONGLONG{32} << 20U)) return;
        std::vector<std::uint8_t> raw(static_cast<std::size_t>(info.cbSize.QuadPart));
        ULONG read = 0;
        if (FAILED(stream->Seek({}, STREAM_SEEK_SET, nullptr)) || FAILED(stream->Read(raw.data(), static_cast<ULONG>(raw.size()), &read)) || read != raw.size()) return;
        encoding = true;
        const UINT width = tv_width;
        encoder.post([this, picture = std::move(raw), generation, width] {
            post([this, jpeg = make_jpeg(picture.data(), picture.size(), width, width * 9 / 16, 0.84f), generation] {
                if (generation != tv_generation) return;
                encoding = false;
                if (sharing && !jpeg.empty()) server.send_tv_frame(jpeg);
            });
        });
    }

    // MARK: mouse and focus

    /// Keys belong to the house unless a web page is docked in front of it.
    void move_focus() const {
        if (is_active()) give_focus();
    }
    void give_focus() const {
        if (closing) return;
        const Slot slot = docked();
        ICoreWebView2Controller* const controller = slot && slot->controller ? slot->controller.get() : house_controller.get();
        if (controller != nullptr) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }
    void show_cursor() const {
        const Slot slot = hovered == Under::wall ? docked() : nullptr;
        SetCursor(locked ? nullptr : slot && slot->cursor != nullptr ? slot->cursor : house_cursor);
    }
    [[nodiscard]] Under under(POINT at) const {
        const Slot slot = docked();
        return slot && slot->controller && slot->layer != nullptr && PtInRect(&slot->bounds, at) ? Under::wall : Under::house;
    }
    void send_mouse(Under whom, UINT message, WPARAM keys, UINT32 data, POINT at) const {
        const Slot slot = whom == Under::wall ? docked() : nullptr;
        ICoreWebView2CompositionController* const page = slot ? slot->composition.get() : whom == Under::house ? house_composition.get() : nullptr;
        if (page == nullptr) return;
        if (slot) { at.x -= slot->bounds.left; at.y -= slot->bounds.top; }
        // WebView2 numbers its mouse events and key states like Windows does.
        page->SendMouseInput(static_cast<COREWEBVIEW2_MOUSE_EVENT_KIND>(message), static_cast<COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS>(keys), data, at);
    }
    void hover(Under whom) {
        if (whom == hovered) return;
        if (hovered != Under::nothing) send_mouse(hovered, WM_MOUSELEAVE, 0, 0, POINT{0, 0});
        hovered = whom;
        if (whom != Under::nothing) show_cursor();
    }

    void on_mouse(UINT message, WPARAM wp, LPARAM lp) {
        POINT at{GET_X_LPARAM(lp), GET_Y_LPARAM(lp)};
        const bool wheel = message == WM_MOUSEWHEEL || message == WM_MOUSEHWHEEL;
        if (wheel) ScreenToClient(window, &at);             // only the wheel comes in screen coordinates
        if (locked && on_locked_mouse(message, wp)) return;
        if (!tracking) {
            TRACKMOUSEEVENT track{sizeof track, TME_LEAVE, window, 0};
            tracking = TrackMouseEvent(&track) != FALSE;
        }
        const Under whom = captured ? *captured : locked ? Under::house : under(at);
        hover(whom);
        const bool down = message == WM_LBUTTONDOWN || message == WM_RBUTTONDOWN || message == WM_MBUTTONDOWN || message == WM_XBUTTONDOWN
            || message == WM_LBUTTONDBLCLK || message == WM_RBUTTONDBLCLK || message == WM_MBUTTONDBLCLK || message == WM_XBUTTONDBLCLK;
        if (down && !captured) {
            SetCapture(window);
            captured = whom;
            const Slot slot = whom == Under::wall ? docked() : nullptr;
            ICoreWebView2Controller* const controller = slot ? slot->controller.get() : house_controller.get();
            if (controller != nullptr) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        }
        UINT32 data = 0;
        if (wheel) data = static_cast<UINT32>(static_cast<INT32>(GET_WHEEL_DELTA_WPARAM(wp)));
        else if (message == WM_XBUTTONDOWN || message == WM_XBUTTONUP || message == WM_XBUTTONDBLCLK) data = GET_XBUTTON_WPARAM(wp);
        const WPARAM keys = GET_KEYSTATE_WPARAM(wp) & 0xFFFFU;
        send_mouse(whom, message, keys, data, at);
        if (captured && message != WM_MOUSEMOVE && !wheel && !down && (keys & (MK_LBUTTON | MK_RBUTTON | MK_MBUTTON | MK_XBUTTON1 | MK_XBUTTON2)) == 0) ReleaseCapture();
    }

    // MARK: mouse-look

    /// True when the event is used up. Outside cabinet games only the left button is special: it clicks what the
    /// crosshair points at, not what lies under the frozen cursor.
    bool on_locked_mouse(UINT message, WPARAM wp) {
        int button = 0;
        bool down = false;
        switch (message) {
        case WM_MOUSEMOVE: return true;                     // raw input has it already
        case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: button = 0; down = true; break;
        case WM_LBUTTONUP: button = 0; break;
        case WM_MBUTTONDOWN: case WM_MBUTTONDBLCLK: button = 1; down = true; break;
        case WM_MBUTTONUP: button = 1; break;
        case WM_RBUTTONDOWN: case WM_RBUTTONDBLCLK: button = 2; down = true; break;
        case WM_RBUTTONUP: button = 2; break;
        case WM_MOUSEWHEEL:
            if (!lock_game) return false;
            if (const int delta = GET_WHEEL_DELTA_WPARAM(wp); delta != 0) tell_house(delta > 0 ? "window.housePointerWheel?.(-1);" : "window.housePointerWheel?.(1);");
            return true;
        default: return lock_game;
        }
        if (!lock_game) {
            if (button != 0) return false;
            if (down) tell_house("window.housePointerClick?.();");
            return true;
        }
        flush_pointer();                                    // the newest aim reaches the game before the shot does
        if (!locked) return true;
        if (down) held.insert(button);
        else if (held.erase(button) == 0) return true;
        tell_button(button, down);
        return true;
    }
    void tell_button(int button, bool down) const { tell_house("window.housePointerButton?.(" + std::to_string(button) + (down ? ",true);" : ",false);")); }
    void release_buttons() {
        for (const int button : std::exchange(held, {})) tell_button(button, false);
    }
    void tell_unlocked(double id, const char* reason) const {
        const std::string number_text = Json(id).dump();
        tell_house("window.housePointerUnlocked?.(" + number_text + (reason != nullptr ? ",'" + std::string(reason) + "'" : std::string()) + ");");
    }
    static bool watch_raw_mouse(HWND hwnd) {
        const RAWINPUTDEVICE mouse{0x01, 0x02, static_cast<DWORD>(hwnd != nullptr ? RIDEV_INPUTSINK : RIDEV_REMOVE), hwnd};
        return RegisterRawInputDevices(&mouse, 1, sizeof mouse) != FALSE;
    }

    void lock_pointer(double id, bool game) {
        if (closing || !is_active() || docked()) { tell_unlocked(id, nullptr); return; }
        move_focus();
        if (locked) {
            release_buttons();
            lock_id = id;
            lock_game = game;
            return;
        }
        // The cursor stays where it is, on one pixel; from the edge of the window it could still click elsewhere.
        POINT at{};
        RECT area{};
        GetCursorPos(&at);
        GetClientRect(window, &area);
        MapWindowPoints(window, nullptr, reinterpret_cast<POINT*>(&area), 2);
        if (!PtInRect(&area, at)) at = {(area.left + area.right) / 2, (area.top + area.bottom) / 2};
        lock_clip = {at.x, at.y, at.x + 1, at.y + 1};
        if (!watch_raw_mouse(window)) { tell_unlocked(id, nullptr); return; }
        if (!ClipCursor(&lock_clip)) { watch_raw_mouse(nullptr); tell_unlocked(id, nullptr); return; }
        if (captured) ReleaseCapture();
        locked = true;
        lock_id = id;
        lock_game = game;
        delta_x = delta_y = 0;
        absolute.reset();
        if (!std::exchange(cursor_hidden, true)) ShowCursor(FALSE);
        SetCursor(nullptr);
        pace();
    }

    /// Always safe to call. `reason` tells the house why: "escape", "blur" or nothing.
    void unlock_pointer(bool tell, const char* reason = nullptr) {
        if (!locked) return;
        locked = false;
        release_buttons();
        lock_game = false;
        delta_x = delta_y = 0;
        watch_raw_mouse(nullptr);
        ClipCursor(nullptr);
        if (std::exchange(cursor_hidden, false)) ShowCursor(TRUE);
        if (is_active()) show_cursor();
        pace();
        move_focus();                                       // never leave the keys on a parked page or the bare window
        if (tell) tell_unlocked(lock_id, reason);
    }

    void on_raw_input(HRAWINPUT handle) {
        RAWINPUT input{};
        UINT size = sizeof input;
        if (!locked || GetRawInputData(handle, RID_INPUT, &input, &size, sizeof(RAWINPUTHEADER)) == static_cast<UINT>(-1) || input.header.dwType != RIM_TYPEMOUSE) return;
        const RAWMOUSE& mouse = input.data.mouse;
        double dx = mouse.lLastX, dy = mouse.lLastY;
        if ((mouse.usFlags & MOUSE_MOVE_ABSOLUTE) != 0) {
            // Remote desktops, virtual machines and pens send positions, as 0 to 65535 across the screen.
            const bool all = (mouse.usFlags & MOUSE_VIRTUAL_DESKTOP) != 0;
            const POINT now{MulDiv(mouse.lLastX, GetSystemMetrics(all ? SM_CXVIRTUALSCREEN : SM_CXSCREEN), 65535), MulDiv(mouse.lLastY, GetSystemMetrics(all ? SM_CYVIRTUALSCREEN : SM_CYSCREEN), 65535)};
            const POINT before = absolute.value_or(now);
            absolute = now;
            dx = now.x - before.x;
            dy = now.y - before.y;
        }
        delta_x += std::clamp<double>(dx, -200, 200);
        delta_y += std::clamp<double>(dy, -200, 200);
    }

    /// One call into the page per refresh instead of one per mouse event.
    void flush_pointer() {
        if (!locked) return;
        if (!is_active()) { unlock_pointer(true, "blur"); return; }
        // Moving windows and other programs can lift the clip.
        if (RECT clip{}; GetClipCursor(&clip) && !EqualRect(&clip, &lock_clip)) ClipCursor(&lock_clip);
        const double dx = std::exchange(delta_x, 0.0), dy = std::exchange(delta_y, 0.0);
        if (dx == 0 && dy == 0) return;
        std::array<char, 96> script{};
        std::snprintf(script.data(), script.size(), "window.housePointerMove?.(%.3f,%.3f);", dx, dy);
        tell_house(script.data());
    }
};

// MARK: files dropped on the house

/// A page that is composed, not a window of its own, only gets drops the shell passes on.
struct DcompShell::Impl::DropTarget : Microsoft::WRL::RuntimeClass<Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>, IDropTarget> {
    explicit DropTarget(Impl* owner) : shell(owner) {}

    IFACEMETHODIMP DragEnter(IDataObject* data, DWORD keys, POINTL at, DWORD* effect) override {
        inside = false;
        dragged = data;
        return DragOver(keys, at, effect);
    }
    IFACEMETHODIMP DragOver(DWORD keys, POINTL at, DWORD* effect) override {
        if (effect == nullptr) return E_INVALIDARG;
        const POINT point = to_client(at);
        if (shell->closing || !shell->house_drops || shell->under(point) != Under::house) {
            leave();
            *effect = DROPEFFECT_NONE;
            return S_OK;
        }
        if (!std::exchange(inside, true)) return shell->house_drops->DragEnter(dragged.get(), keys, point, effect);
        return shell->house_drops->DragOver(keys, point, effect);
    }
    IFACEMETHODIMP DragLeave() override {
        leave();
        dragged.reset();
        return S_OK;
    }
    IFACEMETHODIMP Drop(IDataObject* data, DWORD keys, POINTL at, DWORD* effect) override {
        if (effect == nullptr) return E_INVALIDARG;
        const POINT point = to_client(at);
        dragged.reset();
        if (shell->closing || !shell->house_drops || !std::exchange(inside, false)) {
            *effect = DROPEFFECT_NONE;
            return S_OK;
        }
        return shell->house_drops->Drop(data, keys, point, effect);
    }

private:
    void leave() { if (std::exchange(inside, false) && shell->house_drops) shell->house_drops->DragLeave(); }
    [[nodiscard]] POINT to_client(POINTL at) const {
        POINT point{at.x, at.y};
        ScreenToClient(shell->window, &point);
        return point;
    }
    Impl* shell;
    Com<IDataObject> dragged;
    bool inside = false;
};

void DcompShell::Impl::accept_drops() {
    const auto drops = Microsoft::WRL::Make<DropTarget>(this);
    if (drops && SUCCEEDED(RegisterDragDrop(window, drops.Get()))) drop_target = drops;
}

// MARK: the public face

DcompShell::DcompShell(HINSTANCE instance, ArcadeServer& server) : impl_(std::make_unique<Impl>(instance, server)) {}
DcompShell::~DcompShell() = default;
bool DcompShell::create(int show_command) { return impl_->create(show_command); }
const std::wstring& DcompShell::error() const noexcept { return impl_->error; }

int DcompShell::run() {
    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    impl_->shutdown();
    return static_cast<int>(message.wParam);
}

}  // namespace house
