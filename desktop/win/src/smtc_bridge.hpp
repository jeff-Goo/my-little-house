// smtc_bridge.hpp - Apple Music and NetEase Cloud Music through Windows' system media controls.
#pragma once

#include "win_util.hpp"

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "json_mini.hpp"

namespace house {

/// Any picture Windows can read as a JPEG of at most `max_width` x `max_height` (never enlarged, proportions kept).
/// `quality` 0 to 1. Empty if the picture is broken. For threads that have initialized COM.
[[nodiscard]] std::vector<std::uint8_t> make_jpeg(const std::uint8_t* image, std::size_t size, UINT max_width, UINT max_height, float quality);

/// Watches the two music apps and carries out the house's `stereo` commands, all on one background thread: nothing
/// here ever waits on the UI thread.
class SmtcBridge {
public:
    /// The payload of window.houseStereo.onNativeStatus: { app, running, state, title, artist, pos, dur, inferred,
    /// volume?, coverDataUrl?, hint? }. Called from the bridge's thread.
    using OnStatus = std::function<void(const Json& payload)>;

    explicit SmtcBridge(OnStatus on_status);
    ~SmtcBridge();
    SmtcBridge(const SmtcBridge&) = delete;
    SmtcBridge& operator=(const SmtcBridge&) = delete;

    /// app: music | netease. cmd: status | playpause | play | pause | next | prev | launch | volume | openweb.
    /// Anything else is ignored. `value` is the volume, 0 to 100.
    void command(const std::string& app, const std::string& cmd, std::optional<double> value);
    void stop();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

}  // namespace house
