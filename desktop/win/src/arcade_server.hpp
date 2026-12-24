// arcade_server.hpp - the loopback server behind the house page: static files and the Shared TV socket.
#pragma once

#include <cstdint>
#include <filesystem>
#include <memory>
#include <string>
#include <vector>

namespace house {

/// 32 random bytes from the system's generator as 64 lower-case hex characters; "" if it fails.
[[nodiscard]] std::string make_tv_token();

/// Serves http://127.0.0.1:<port>/arcade/ from one folder, to this machine only.
/// One thread owns every socket; the send_ and close_ functions may be called from any thread.
class ArcadeServer {
public:
    explicit ArcadeServer(const std::filesystem::path& arcade_root);
    ~ArcadeServer();
    ArcadeServer(const ArcadeServer&) = delete;
    ArcadeServer& operator=(const ArcadeServer&) = delete;

    /// Listens on `preferred` (the port remembered from last time, so the page keeps its storage), or on any
    /// free port when that is 0 or taken. False: see error().
    bool start(std::uint16_t preferred);
    void stop();

    [[nodiscard]] std::uint16_t port() const noexcept;
    [[nodiscard]] const std::string& tv_token() const noexcept;
    [[nodiscard]] const std::string& error() const noexcept;

    /// One JPEG to the Shared TV. Dropped while the previous picture is still on its way.
    void send_tv_frame(const std::vector<std::uint8_t>& jpeg);
    /// Int16LE stereo to the Shared TV. Dropped while eight chunks are still waiting.
    void send_tv_audio(const std::vector<std::uint8_t>& pcm, std::uint32_t sample_rate);
    /// The shell stopped sharing: ends the socket politely (1000).
    void close_tv_client();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

}  // namespace house
