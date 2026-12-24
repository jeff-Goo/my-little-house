// dcomp_shell.hpp - the window: the house page, the web pages on its walls, and everything the house asks Windows for.
#pragma once

#include "win_util.hpp"

#include <memory>
#include <string>

namespace house {

class ArcadeServer;

/// The house page is transparent where a wall screen shows. DirectComposition stacks, bottom to top: the night sky's
/// indigo, the parked wall page (bent onto the wall by a homography), the house, a docked wall page, the splash.
///
/// Belongs to one STA thread that has called OleInitialize.
class DcompShell {
public:
    DcompShell(HINSTANCE instance, ArcadeServer& server);
    ~DcompShell();
    DcompShell(const DcompShell&) = delete;
    DcompShell& operator=(const DcompShell&) = delete;

    /// Opens the window and starts loading the house. False: see error().
    bool create(int show_command);
    /// Runs until the window is closed. Everything the shell started has ended when this returns.
    int run();
    [[nodiscard]] const std::wstring& error() const noexcept;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

}  // namespace house
