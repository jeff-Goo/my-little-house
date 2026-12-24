// wasapi_stage.hpp - the wall page's (or a music app's) sound, taken from Windows and played back through WallStageDSP;
// and the same sound, untouched, for the Shared TV.
#pragma once

#include "win_util.hpp"

#include <array>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "wall_stage_dsp.hpp"

namespace house {

/// Process loopback exists from Windows 10 build 20348 on.
[[nodiscard]] bool is_process_loopback_supported();

/// The main process of "music" (Apple Music, else iTunes) or "netease"; 0 while it is not running.
[[nodiscard]] DWORD find_music_app(std::string_view source);

// The volume-mixer level of a process and its children, 0 to 100. For threads that have initialized COM.
[[nodiscard]] std::optional<int> app_volume(DWORD pid);
bool set_app_volume(DWORD pid, int percent);

/// The acoustic stage for other programs' sound.
///
/// The user must never lose sound because of it. The source is first only listened to. Once real samples arrive, it is
/// muted in the volume mixer while its captured sound plays through the stage; if the capture falls silent with the
/// mute, this Windows cannot do both, the mute is taken back at once and the stage reports 'mute-blocks-loopback'.
/// Every way out unmutes. Windows remembers a mute beyond the program that set it, so a note in the registry lets the
/// next launch repair what a crash left behind.
///
/// All functions may be called from the UI thread and return at once, except shutdown(). The callbacks come from the
/// stage's own thread.
class WasapiWallAudioStage {
public:
    /// state: waiting | live | unavailable | off
    using OnState = std::function<void(const std::string& state, const std::string& detail)>;
    using OnLevels = std::function<void(const std::array<float, 7>& levels)>;

    WasapiWallAudioStage(OnState on_state, OnLevels on_levels);
    ~WasapiWallAudioStage();
    WasapiWallAudioStage(const WasapiWallAudioStage&) = delete;
    WasapiWallAudioStage& operator=(const WasapiWallAudioStage&) = delete;

    /// The wall's browser process; 0 when it has ended.
    void set_browser_pid(DWORD pid);
    /// The house's own browser process; kept unmuted because Windows saves mixer mutes per executable name.
    void set_house_pid(DWORD pid);
    void run(const WallStageRequest& request);
    void stop();
    /// Unmutes everything and ends the threads before it returns.
    void shutdown();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/// A process tree's sound as 48 kHz Int16LE stereo, without muting anything. Silence is not sent, except three chunks
/// after sound ends, so that the receiver's ring runs empty cleanly.
class WasapiTvAudioCapturer {
public:
    static constexpr std::uint32_t kRate = 48000;
    using OnAudio = std::function<void(const std::vector<std::uint8_t>& pcm, std::uint32_t sample_rate)>;
    using OnReady = std::function<void(bool ok)>;

    WasapiTvAudioCapturer();
    ~WasapiTvAudioCapturer();
    WasapiTvAudioCapturer(const WasapiTvAudioCapturer&) = delete;
    WasapiTvAudioCapturer& operator=(const WasapiTvAudioCapturer&) = delete;

    /// Both callbacks come from the capture thread. `on_ready` is called with true once, and with false when capture
    /// cannot start or breaks off.
    void start(DWORD pid, OnAudio on_audio, OnReady on_ready);
    void stop();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

}  // namespace house
