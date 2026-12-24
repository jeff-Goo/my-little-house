// http_proto.hpp - the loopback server's protocol rules: HTTP/1.1 requests and RFC 6455 frames.
// Portable C++20 without a socket header; arcade_server.cpp only moves bytes.
#pragma once

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "json_mini.hpp"   // is_valid_utf8

namespace house {

inline constexpr std::string_view kLoopback = "127.0.0.1";
inline constexpr std::size_t kMaxHeaderBytes = 16384;

// MARK: text

[[nodiscard]] inline std::string ascii_lower(std::string_view text) {
    std::string out(text);
    for (char& c : out) {
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    }
    return out;
}

[[nodiscard]] constexpr std::string_view trim_space(std::string_view text) noexcept {
    while (!text.empty() && (text.front() == ' ' || text.front() == '\t')) text.remove_prefix(1);
    while (!text.empty() && (text.back() == ' ' || text.back() == '\t')) text.remove_suffix(1);
    return text;
}

/// Looks at every byte of `b`, no matter where the first difference is; `b` is the secret.
[[nodiscard]] inline bool constant_time_equal(std::string_view a, std::string_view b) noexcept {
    volatile unsigned diff = a.size() == b.size() ? 0U : 1U;
    for (std::size_t i = 0; i < b.size(); ++i) {
        const unsigned given = i < a.size() ? static_cast<unsigned char>(a[i]) : 0U;
        diff = diff | (given ^ static_cast<unsigned char>(b[i]));
    }
    return diff == 0U;
}

/// Decodes %XX once. Nothing for a broken escape or when the result is not UTF-8.
[[nodiscard]] inline std::optional<std::string> percent_decode(std::string_view text) {
    const auto hex = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    std::string out;
    out.reserve(text.size());
    for (std::size_t i = 0; i < text.size(); ++i) {
        if (text[i] != '%') { out.push_back(text[i]); continue; }
        if (text.size() - i < 3) return std::nullopt;
        const int high = hex(text[i + 1]), low = hex(text[i + 2]);
        if (high < 0 || low < 0) return std::nullopt;
        out.push_back(static_cast<char>(static_cast<unsigned char>(high * 16 + low)));
        i += 2;
    }
    if (!is_valid_utf8(out)) return std::nullopt;
    return out;
}

// MARK: SHA-1, Base64, Sec-WebSocket-Accept

/// RFC 3174. Only for the WebSocket handshake, never as a security primitive.
[[nodiscard]] inline std::array<std::uint8_t, 20> sha1(std::string_view data) {
    const auto rotate = [](std::uint32_t v, unsigned by) { return (v << by) | (v >> (32U - by)); };
    std::vector<std::uint8_t> bytes(data.size());
    std::transform(data.begin(), data.end(), bytes.begin(), [](char c) { return static_cast<std::uint8_t>(c); });
    const std::uint64_t bits = static_cast<std::uint64_t>(data.size()) * 8U;
    bytes.push_back(0x80);
    while (bytes.size() % 64 != 56) bytes.push_back(0);
    for (unsigned shift = 64; shift > 0;) {
        shift -= 8;
        bytes.push_back(static_cast<std::uint8_t>((bits >> shift) & 0xFFU));
    }
    std::array<std::uint32_t, 5> h{0x67452301U, 0xEFCDAB89U, 0x98BADCFEU, 0x10325476U, 0xC3D2E1F0U};
    for (std::size_t block = 0; block < bytes.size(); block += 64) {
        std::array<std::uint32_t, 80> w{};
        for (std::size_t i = 0; i < 16; ++i) {
            const std::size_t at = block + i * 4;
            w[i] = static_cast<std::uint32_t>(bytes[at]) << 24U | static_cast<std::uint32_t>(bytes[at + 1]) << 16U
                 | static_cast<std::uint32_t>(bytes[at + 2]) << 8U | static_cast<std::uint32_t>(bytes[at + 3]);
        }
        for (std::size_t i = 16; i < 80; ++i) w[i] = rotate(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
        for (std::size_t i = 0; i < 80; ++i) {
            std::uint32_t f = 0, k = 0;
            if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999U; }
            else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1U; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDCU; }
            else { f = b ^ c ^ d; k = 0xCA62C1D6U; }
            const std::uint32_t next = rotate(a, 5) + f + e + k + w[i];
            e = d; d = c; c = rotate(b, 30); b = a; a = next;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
    }
    std::array<std::uint8_t, 20> out{};
    for (std::size_t i = 0; i < out.size(); ++i) {
        out[i] = static_cast<std::uint8_t>((h[i / 4] >> (24U - 8U * static_cast<unsigned>(i % 4))) & 0xFFU);
    }
    return out;
}

[[nodiscard]] inline std::string base64_encode(std::span<const std::uint8_t> data) {
    static constexpr char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve((data.size() + 2) / 3 * 4);
    for (std::size_t i = 0; i < data.size(); i += 3) {
        const std::size_t left = data.size() - i;
        const std::uint32_t group = static_cast<std::uint32_t>(data[i]) << 16U
            | (left > 1 ? static_cast<std::uint32_t>(data[i + 1]) << 8U : 0U)
            | (left > 2 ? static_cast<std::uint32_t>(data[i + 2]) : 0U);
        out.push_back(table[(group >> 18U) & 63U]);
        out.push_back(table[(group >> 12U) & 63U]);
        out.push_back(left > 1 ? table[(group >> 6U) & 63U] : '=');
        out.push_back(left > 2 ? table[group & 63U] : '=');
    }
    return out;
}

[[nodiscard]] inline std::string ws_accept_key(std::string_view client_key) {
    return base64_encode(sha1(std::string(client_key) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
}

/// Sixteen bytes in Base64: 22 characters and "==".
[[nodiscard]] inline bool is_ws_client_key(std::string_view key) noexcept {
    if (key.size() != 24 || key.substr(22) != "==") return false;
    return std::all_of(key.begin(), key.begin() + 22, [](char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '/';
    });
}

// MARK: files

/// The content type for a file name, or "" for a kind the house does not serve.
[[nodiscard]] inline std::string_view mime_type(std::string_view path) {
    static constexpr std::pair<std::string_view, std::string_view> table[] = {
        {"html", "text/html; charset=utf-8"}, {"js", "text/javascript; charset=utf-8"},
        {"css", "text/css; charset=utf-8"}, {"json", "application/json"},
        {"svg", "image/svg+xml"}, {"png", "image/png"}, {"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"},
        {"webp", "image/webp"}, {"gif", "image/gif"}, {"ico", "image/x-icon"}, {"pdf", "application/pdf"},
        {"woff2", "font/woff2"}, {"mp3", "audio/mpeg"}, {"m4a", "audio/mp4"}, {"ogg", "audio/ogg"},
        {"wav", "audio/wav"}, {"mp4", "video/mp4"}, {"webm", "video/webm"},
    };
    const std::size_t slash = path.rfind('/');
    if (slash != std::string_view::npos) path.remove_prefix(slash + 1);
    const std::size_t dot = path.rfind('.');
    if (dot == std::string_view::npos) return {};
    const std::string kind = ascii_lower(path.substr(dot + 1));
    for (const auto& [name, type] : table) {
        if (kind == name) return type;
    }
    return {};
}

/// True when a decoded path below /arcade/ names a plain file on every system.
/// Beyond traversal this refuses what only Windows would reinterpret: drive letters and alternate data streams
/// (':'), wildcards, names ending in a dot or space, and device names such as CON or NUL.js.
[[nodiscard]] inline bool is_safe_relative_path(std::string_view path) {
    if (path.empty()) return true;                     // the start page
    for (std::size_t i = 0; i < path.size(); ++i) {
        const unsigned c = static_cast<unsigned char>(path[i]);
        if (c < 0x20U || c == 0x7FU) return false;
        if (c == 0xC2U && i + 1 < path.size() && static_cast<unsigned char>(path[i + 1]) < 0xA0U) return false;  // C1
        if (std::string_view("\\:*?\"<>|").find(path[i]) != std::string_view::npos) return false;
    }
    static constexpr std::string_view devices[] = {"con", "prn", "aux", "nul", "conin$", "conout$"};
    for (;;) {
        const std::size_t slash = path.find('/');
        const std::string_view part = path.substr(0, slash);
        if (part.empty() || part.front() == '.' || part.back() == '.' || part.back() == ' ') return false;
        std::string_view stem = part.substr(0, part.find('.'));
        while (!stem.empty() && stem.back() == ' ') stem.remove_suffix(1);
        const std::string name = ascii_lower(stem);
        if (std::find(std::begin(devices), std::end(devices), name) != std::end(devices)) return false;
        if (name.size() >= 4 && (name.starts_with("com") || name.starts_with("lpt"))) {
            const std::string_view number = std::string_view(name).substr(3);
            if (number.size() == 1 && number[0] >= '0' && number[0] <= '9') return false;
            if (number == "\xC2\xB9" || number == "\xC2\xB2" || number == "\xC2\xB3") return false;    // superscript 1 2 3
        }
        if (slash == std::string_view::npos) return true;
        path.remove_prefix(slash + 1);
    }
}

// MARK: requests

struct HttpRequest {
    int status = 400;                 ///< 200: go on. Anything else: answer with it and close, except 404 (see keep_alive).
    std::string method;               ///< GET or HEAD
    bool http11 = false;
    bool keep_alive = false;
    bool tv_stream = false;           ///< the target is /tv-stream: continue with check_tv_upgrade()
    std::string path;                 ///< decoded, below /arcade/; "index.html" for the folder itself
    std::string_view content_type;    ///< static storage
    std::optional<std::string> tv_token;
    std::vector<std::pair<std::string, std::string>> fields;      ///< names in lower case, in order

    [[nodiscard]] bool ok() const noexcept { return status == 200; }
    [[nodiscard]] bool head_only() const noexcept { return method == "HEAD"; }
    /// Every value sent under a (lower-case) name.
    [[nodiscard]] std::vector<std::string_view> values(std::string_view name) const {
        std::vector<std::string_view> out;
        for (const auto& [key, value] : fields) {
            if (key == name) out.push_back(value);
        }
        return out;
    }
    /// True when the field was sent exactly once with exactly this value.
    [[nodiscard]] bool only(std::string_view name, std::string_view value) const {
        const auto all = values(name);
        return all.size() == 1 && all[0] == value;
    }
    /// True when a comma-separated field lists `token` (lower case).
    [[nodiscard]] bool lists(std::string_view name, std::string_view token) const {
        for (std::string_view value : values(name)) {
            for (;;) {
                const std::size_t comma = value.find(',');
                if (ascii_lower(trim_space(value.substr(0, comma))) == token) return true;
                if (comma == std::string_view::npos) break;
                value.remove_prefix(comma + 1);
            }
        }
        return false;
    }
};

/// Bytes up to and including the blank line, or 0 while it has not arrived.
[[nodiscard]] inline std::size_t http_header_length(std::string_view buffer) noexcept {
    const std::size_t end = buffer.find("\r\n\r\n");
    return end == std::string_view::npos ? 0 : end + 4;
}

/// Checks one request header (with or without its closing blank line) in the order of HouseDesktop.swift:
/// 431 size, 400 syntax, 403 Host, 405 method, then the Shared TV socket or a file (404).
/// `port` is the one the server listens on; any other Host is DNS rebinding or a mistake.
[[nodiscard]] inline HttpRequest parse_http_request(std::string_view header_block, std::uint16_t port) {
    HttpRequest out;
    if (const std::size_t end = header_block.find("\r\n\r\n"); end != std::string_view::npos) {
        header_block = header_block.substr(0, end);
    }
    if (header_block.size() + 4 > kMaxHeaderBytes) { out.status = 431; return out; }

    const auto next_line = [&header_block]() {
        const std::size_t end = header_block.find("\r\n");
        const std::string_view line = header_block.substr(0, end);
        header_block.remove_prefix(end == std::string_view::npos ? header_block.size() : end + 2);
        return line;
    };
    const auto clean = [](std::string_view line) {      // a bare CR, LF or NUL is request smuggling, not a header
        return std::none_of(line.begin(), line.end(), [](char c) {
            const unsigned code = static_cast<unsigned char>(c);
            return (code < 0x20U && c != '\t') || code == 0x7FU;
        });
    };

    const std::string_view request = next_line();
    const std::size_t first = request.find(' '), last = request.rfind(' ');
    if (!clean(request) || first == std::string_view::npos || first == 0 || last <= first + 1) return out;
    const std::string_view method = request.substr(0, first), version = request.substr(last + 1);
    std::string_view target = request.substr(first + 1, last - first - 1);
    if (target.find_first_of(" \t") != std::string_view::npos) return out;
    if (version != "HTTP/1.1" && version != "HTTP/1.0") return out;
    out.http11 = version == "HTTP/1.1";
    while (!header_block.empty()) {
        const std::string_view line = next_line();
        const std::size_t colon = line.find(':');
        if (!clean(line) || colon == std::string_view::npos || colon == 0) return out;
        const std::string_view name = line.substr(0, colon);
        if (name.find_first_of(" \t") != std::string_view::npos) return out;        // also refuses folded lines
        out.fields.emplace_back(ascii_lower(name), std::string(trim_space(line.substr(colon + 1))));
    }

    if (!out.only("host", std::string(kLoopback) + ":" + std::to_string(port))) { out.status = 403; return out; }
    if (method != "GET" && method != "HEAD") { out.status = 405; return out; }
    out.method = std::string(method);

    std::string_view query;
    if (const std::size_t mark = target.find('?'); mark != std::string_view::npos) {
        query = target.substr(mark + 1);
        target = target.substr(0, mark);
    }
    if (target == "/tv-stream") {
        out.tv_stream = true;
        int seen = 0;
        while (!query.empty()) {
            const std::size_t amp = query.find('&');
            const std::string_view pair = query.substr(0, amp);
            if (pair.starts_with("token=")) { out.tv_token = percent_decode(pair.substr(6)); ++seen; }
            query.remove_prefix(amp == std::string_view::npos ? query.size() : amp + 1);
        }
        if (seen != 1) out.tv_token.reset();
        out.status = 200;
        return out;
    }

    // The connection stays open only after a plain HTTP/1.1 request without a body.
    const auto lengths = out.values("content-length");
    out.keep_alive = out.http11 && !out.lists("connection", "close") && out.values("transfer-encoding").empty()
        && std::all_of(lengths.begin(), lengths.end(), [](std::string_view v) { return v == "0"; });
    out.status = 404;
    static constexpr std::string_view base = "/arcade/";
    const auto path = percent_decode(target);
    if (!path || !path->starts_with(base)) return out;
    std::string relative = path->substr(base.size());
    if (!is_safe_relative_path(relative)) return out;
    if (relative.empty()) relative = "index.html";
    out.content_type = mime_type(relative);
    if (out.content_type.empty()) return out;
    out.path = std::move(relative);
    out.status = 200;
    return out;
}

[[nodiscard]] constexpr std::string_view http_reason(int status) noexcept {
    switch (status) {
    case 101: return "Switching Protocols";
    case 200: return "OK";
    case 400: return "Bad Request";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 426: return "Upgrade Required";
    case 431: return "Request Header Fields Too Large";
    default: return "Internal Server Error";
    }
}

/// The response header, blank line included.
[[nodiscard]] inline std::string build_http_response_head(int status, std::string_view type, std::uint64_t length, bool keep_alive) {
    std::string out = "HTTP/1.1 " + std::to_string(status) + " ";
    out += http_reason(status);
    out += "\r\nContent-Type: ";
    out += type.empty() ? std::string_view("text/plain") : type;
    out += "\r\nContent-Length: " + std::to_string(length) + "\r\n";
    out += keep_alive ? "Connection: keep-alive\r\nKeep-Alive: timeout=15\r\n" : "Connection: close\r\n";
    out += "X-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\n"
           "Content-Security-Policy: frame-ancestors 'self'\r\n";
    if (status == 405) out += "Allow: GET, HEAD\r\n";
    if (status == 426) out += "Sec-WebSocket-Version: 13\r\n";
    out += "\r\n";
    return out;
}

/// Decides a /tv-stream request: 101 with the complete response in `response`, else 400, 403 or 426.
struct TvUpgrade {
    int status = 400;
    std::string response;
};
[[nodiscard]] inline TvUpgrade check_tv_upgrade(const HttpRequest& request, std::uint16_t port, std::string_view secret) {
    if (!request.ok() || !request.tv_stream || request.method != "GET" || !request.http11) return {400, {}};
    if (!request.only("origin", "http://" + std::string(kLoopback) + ":" + std::to_string(port))) return {403, {}};
    if (secret.empty() || !request.tv_token || !constant_time_equal(*request.tv_token, secret)) return {403, {}};
    const auto upgrade = request.values("upgrade"), keys = request.values("sec-websocket-key");
    if (upgrade.size() != 1 || ascii_lower(upgrade[0]) != "websocket" || !request.lists("connection", "upgrade")
        || keys.size() != 1 || !is_ws_client_key(keys[0])) return {400, {}};
    if (!request.only("sec-websocket-version", "13")) return {426, {}};
    return {101, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
                     + ws_accept_key(keys[0]) + "\r\n\r\n"};
}

// MARK: WebSocket frames (RFC 6455, server side)

inline constexpr std::uint64_t kWsMaxClientPayload = 65536;

struct WsClientFrame {
    enum class State { incomplete, invalid, frame };
    State state = State::incomplete;
    std::uint16_t close_code = 0;               ///< invalid: 1002 protocol error, 1009 too big
    std::uint8_t opcode = 0;
    bool fin = false;
    std::vector<std::uint8_t> payload;          ///< unmasked
    std::size_t consumed = 0;                   ///< bytes of the buffer this frame used
};

/// Reads one client frame from the front of the buffer.
[[nodiscard]] inline WsClientFrame parse_ws_client_frame(const std::uint8_t* data, std::size_t len) {
    WsClientFrame out;
    const auto invalid = [](std::uint16_t code) {
        WsClientFrame bad;
        bad.state = WsClientFrame::State::invalid;
        bad.close_code = code;
        return bad;
    };
    if (data == nullptr || len < 2) return out;
    const unsigned b0 = data[0], b1 = data[1], opcode = b0 & 0x0FU;
    if ((b0 & 0x70U) != 0U) return invalid(1002);                              // no extension was negotiated
    if (!(opcode <= 0x2U || (opcode >= 0x8U && opcode <= 0xAU))) return invalid(1002);
    if ((b1 & 0x80U) == 0U) return invalid(1002);                              // clients must mask
    std::uint64_t length = b1 & 0x7FU;
    std::size_t offset = 2;
    if (length == 126) {
        if (len < 4) return out;
        length = static_cast<std::uint64_t>(data[2]) << 8U | data[3];
        if (length < 126) return invalid(1002);                                // not the shortest form
        offset = 4;
    } else if (length == 127) {
        if (len < 10) return out;
        if ((data[2] & 0x80U) != 0U) return invalid(1002);
        length = 0;
        for (std::size_t i = 2; i < 10; ++i) length = length << 8U | data[i];
        if (length <= 65535) return invalid(1002);
        offset = 10;
    }
    const bool fin = (b0 & 0x80U) != 0U;
    if ((opcode & 0x08U) != 0U && (length > 125 || !fin)) return invalid(1002);
    if (opcode == 0x8U && length == 1) return invalid(1002);
    if (length > kWsMaxClientPayload) return invalid(1009);
    const std::size_t size = static_cast<std::size_t>(length), total = offset + 4 + size;
    if (len < total) return out;
    const std::uint8_t* mask = data + offset;
    const std::uint8_t* body = mask + 4;
    out.payload.resize(size);
    for (std::size_t i = 0; i < size; ++i) out.payload[i] = static_cast<std::uint8_t>(body[i] ^ mask[i & 3U]);
    out.state = WsClientFrame::State::frame;
    out.opcode = static_cast<std::uint8_t>(opcode);
    out.fin = fin;
    out.consumed = total;
    return out;
}

/// One unmasked, final server frame whose payload is `prefix` followed by `payload`.
[[nodiscard]] inline std::vector<std::uint8_t> build_ws_server_frame(std::uint8_t opcode, std::span<const std::uint8_t> prefix,
                                                                     std::span<const std::uint8_t> payload) {
    const std::uint64_t length = static_cast<std::uint64_t>(prefix.size()) + payload.size();
    std::vector<std::uint8_t> out;
    out.reserve(static_cast<std::size_t>(length) + 10);
    out.push_back(static_cast<std::uint8_t>(0x80U | (opcode & 0x0FU)));
    unsigned length_bytes = 0;
    if (length < 126) {
        out.push_back(static_cast<std::uint8_t>(length));
    } else if (length <= 65535) {
        out.push_back(126);
        length_bytes = 2;
    } else {
        out.push_back(127);
        length_bytes = 8;
    }
    while (length_bytes > 0) {
        --length_bytes;
        out.push_back(static_cast<std::uint8_t>((length >> (8U * length_bytes)) & 0xFFU));
    }
    out.insert(out.end(), prefix.begin(), prefix.end());
    out.insert(out.end(), payload.begin(), payload.end());
    return out;
}

[[nodiscard]] inline std::vector<std::uint8_t> build_ws_server_frame(std::uint8_t opcode, const std::uint8_t* payload, std::size_t len) {
    return build_ws_server_frame(opcode, std::span<const std::uint8_t>{}, std::span(payload, payload != nullptr ? len : 0));
}

[[nodiscard]] inline std::vector<std::uint8_t> build_ws_close_frame(std::uint16_t code) {
    const std::array<std::uint8_t, 2> body{static_cast<std::uint8_t>(code >> 8U), static_cast<std::uint8_t>(code & 0xFFU)};
    return build_ws_server_frame(0x8, body.data(), body.size());
}

/// Shared TV picture: 0x01, then the JPEG.
[[nodiscard]] inline std::vector<std::uint8_t> build_tv_jpeg_frame(const std::uint8_t* jpeg, std::size_t len) {
    const std::array<std::uint8_t, 1> tag{0x01};
    return build_ws_server_frame(0x2, tag, std::span(jpeg, jpeg != nullptr ? len : 0));
}

/// Shared TV sound: 0x02, the sample rate (u32, little endian), then Int16LE stereo samples.
[[nodiscard]] inline std::vector<std::uint8_t> build_tv_pcm_frame(std::uint32_t sample_rate, const std::uint8_t* pcm, std::size_t pcm_len) {
    const std::array<std::uint8_t, 5> tag{0x02, static_cast<std::uint8_t>(sample_rate & 0xFFU),
                                          static_cast<std::uint8_t>((sample_rate >> 8U) & 0xFFU),
                                          static_cast<std::uint8_t>((sample_rate >> 16U) & 0xFFU),
                                          static_cast<std::uint8_t>(sample_rate >> 24U)};
    return build_ws_server_frame(0x2, tag, std::span(pcm, pcm != nullptr ? pcm_len : 0));
}

}  // namespace house
