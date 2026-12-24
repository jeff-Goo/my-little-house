// main.cpp - checks what the house needs, starts its server, opens its window, and cleans up behind it.
#include "win_util.hpp"

#include <ole2.h>
#include <shellapi.h>

#include <winrt/base.h>
#include <wil/resource.h>

#include <WebView2.h>

#include <filesystem>
#include <string>
#include <system_error>

#include "arcade_server.hpp"
#include "dcomp_shell.hpp"

#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")

namespace {

constexpr wchar_t kName[] = L"我的小屋";

void complain(const std::wstring& message) { MessageBoxW(nullptr, message.c_str(), kName, MB_OK | MB_ICONERROR | MB_SETFOREGROUND); }

/// The first argument, else the "arcade" folder next to the program. Empty when neither holds the house.
std::filesystem::path find_arcade() {
    std::error_code ignored;
    const auto is_house = [&ignored](const std::filesystem::path& folder) { return std::filesystem::is_regular_file(folder / L"index.html", ignored); };
    int count = 0;
    const wil::unique_hlocal_ptr<PWSTR[]> arguments(CommandLineToArgvW(GetCommandLineW(), &count));
    if (arguments && count >= 2 && arguments[1][0] != L'-' && arguments[1][0] != L'\0') {
        const std::filesystem::path folder = std::filesystem::absolute(arguments[1], ignored);
        return is_house(folder) ? folder : std::filesystem::path();
    }
    std::wstring self(32768, L'\0');
    self.resize(GetModuleFileNameW(nullptr, self.data(), static_cast<DWORD>(self.size())));
    const std::filesystem::path folder = std::filesystem::path(self).parent_path() / L"arcade";
    return is_house(folder) ? folder : std::filesystem::path();
}

/// True when the WebView2 runtime is installed; otherwise offers to fetch it.
bool has_webview2() {
    wil::unique_cotaskmem_string version;
    if (SUCCEEDED(GetAvailableCoreWebView2BrowserVersionString(nullptr, &version)) && version && version.get()[0] != L'\0') return true;
    const int answer = MessageBoxW(nullptr,
        L"小屋需要 Microsoft Edge WebView2 运行时才能打开，这台电脑上还没有安装。\n\n现在去微软官网下载吗？安装完成后，再打开一次小屋就好。",
        kName, MB_YESNO | MB_ICONINFORMATION | MB_SETFOREGROUND);
    if (answer == IDYES) ShellExecuteW(nullptr, L"open", L"https://go.microsoft.com/fwlink/p/?LinkId=2124703", nullptr, nullptr, SW_SHOWNORMAL);
    return false;
}

/// One house at a time: they would share a port and a browser profile. True when this one may start; otherwise the
/// one that is open comes to the front. One that is just closing is waited for.
bool is_only_house(HANDLE mutex) {
    if (mutex == nullptr) return true;
    for (int i = 0; i < 50; ++i) {
        const DWORD answer = WaitForSingleObject(mutex, 200);
        if (answer == WAIT_OBJECT_0 || answer == WAIT_ABANDONED) return true;
        const HWND other = FindWindowW(L"HouseDesktopWindow", nullptr);
        if (other == nullptr || !IsWindowVisible(other)) continue;
        if (IsIconic(other)) ShowWindowAsync(other, SW_RESTORE);
        SetForegroundWindow(other);
        return false;
    }
    return false;
}

int open_house(HINSTANCE instance, int show) {
    const std::filesystem::path arcade = find_arcade();
    if (arcade.empty()) {
        complain(L"找不到小屋的内容（arcade 文件夹）。请重新解压或安装。");
        return 2;
    }
    if (!has_webview2()) return 3;

    // The page's storage belongs to its address: come back to the same port whenever it is free.
    house::ArcadeServer server(arcade);
    const DWORD remembered = house::read_setting(L"Port").value_or(0);
    const std::uint16_t preferred = remembered >= 1024 && remembered <= 65535 ? static_cast<std::uint16_t>(remembered) : 47831;
    if (!server.start(preferred)) {
        complain(L"小屋的本地服务无法启动。\n\n" + house::widen(server.error()));
        return 4;
    }
    if (remembered == 0) house::write_setting(L"Port", server.port());

    int result = 0;
    {
        house::DcompShell shell(instance, server);
        if (shell.create(show)) {
            result = shell.run();
        } else {
            complain(shell.error());
            result = 5;
        }
    }                                                       // pointer, sound, music and browsers end here, then the server
    server.stop();
    return result;
}

}  // namespace

int WINAPI wWinMain(_In_ HINSTANCE instance, _In_opt_ HINSTANCE, _In_ PWSTR, _In_ int show) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);      // fails harmlessly when the manifest said it already

    const wil::unique_handle only(CreateMutexW(nullptr, FALSE, L"Local\\MyLittleHouse.HouseDesktop"));
    if (!is_only_house(only.get())) return 0;

    // One apartment, one owner. OleInitialize only adds a count to it, and brings drag and drop.
    winrt::init_apartment(winrt::apartment_type::single_threaded);
    int result = 1;
    if (SUCCEEDED(OleInitialize(nullptr))) {
        try {
            result = open_house(instance, show);
        } catch (const std::exception& error) {
            complain(L"小屋遇到问题，需要关闭。\n\n" + house::widen(error.what()));
        } catch (const winrt::hresult_error& error) {
            complain(L"小屋遇到问题，需要关闭。\n\n" + std::wstring(error.message()));
        }
        OleUninitialize();
    }
    winrt::uninit_apartment();
    return result;
}
