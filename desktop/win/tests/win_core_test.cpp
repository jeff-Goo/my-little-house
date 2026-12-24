// win_core_test.cpp - tests for the portable core of the Windows shell. No framework: exit code 0 means all passed.
//   clang++ -std=c++20 -O2 -Wall -Wextra -Werror tests/win_core_test.cpp -o win_core_test && ./win_core_test
//   cl /std:c++20 /O2 /EHsc /utf-8 /W4 /WX tests\win_core_test.cpp && win_core_test.exe
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include "../src/homography.hpp"
#include "../src/http_proto.hpp"
#include "../src/json_mini.hpp"
#include "../src/wall_scripts.hpp"
#include "../src/wall_stage_dsp.hpp"

namespace {

using namespace house;
using namespace std::string_literals;
using namespace std::string_view_literals;

int checks = 0, failures = 0;

void check(bool ok, const char* what, int line, const std::string& detail = {}) {
    ++checks;
    if (ok) return;
    ++failures;
    std::printf("FAIL line %d: %s%s%s\n", line, what, detail.empty() ? "" : "  <- ", detail.c_str());
}
#define CHECK(expression) check(static_cast<bool>(expression), #expression, __LINE__)
#define CHECK_FOR(expression, detail) check(static_cast<bool>(expression), #expression, __LINE__, detail)

constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();
constexpr double kInf = std::numeric_limits<double>::infinity();

// MARK: JSON

void test_json() {
    const auto message = Json::parse(R"({"action":"open","url":"https://music.163.com/#/song?id=1","rect":{"x":1.5,"y":-2e2},"resume":true,"list":[1,"二",null,false]})");
    CHECK(message && message->is_object());
    if (message) {
        CHECK(message->get("action").as_string() == "open");
        CHECK(message->get("rect").get("x").as_double() == 1.5 && message->get("rect").get("y").as_int() == -200);
        CHECK(message->get("resume").as_bool());
        CHECK(message->get("list").size() == 4 && message->get("list").at(1).as_string() == "二");
        CHECK(message->has("list") && !message->has("nothing"));
        CHECK(message->get("nothing").get("deeper").at(9).is_null());
        // A wrong type gives the fallback and never converts.
        CHECK(message->get("action").as_double(7) == 7 && !message->get("rect").as_bool() && message->get("resume").as_int(-1) == -1);
        CHECK(Json::parse(message->dump()) == message);
    }

    const std::string chinese = "我的小屋 · 七扇门 🎄 \"引号\" \\ / \n\t\r\b\f \x01 \x7F é";
    const auto back = Json::parse(Json(chinese).dump());
    CHECK(back && back->as_string() == chinese);
    CHECK(Json("a\"b\\c\n\x01").dump() == R"("a\"b\\c\n\u0001")");
    CHECK(Json("\xE2\x80\xA8").dump() == R"("\u2028")");
    CHECK(Json("bad \xFF\xC0\x80 end").dump() == "\"bad \xEF\xBF\xBD\xEF\xBF\xBD\xEF\xBF\xBD end\"");

    const auto text = [](std::string_view source) { const auto v = Json::parse(source); return v && v->is_string() ? v->as_string() : "<none>"s; };
    CHECK(text(R"("\u6211\u7684\u00e9\u0041")") == "我的éA");
    CHECK(text(R"("\ud83c\udf84")") == "🎄" && text(R"("\uD834\uDD1E")") == "\xF0\x9D\x84\x9E");
    CHECK(text(R"("\/\b\f\n\r\t\"\\")") == "/\b\f\n\r\t\"\\");
    CHECK(text(R"("a\u0000b")") == "a\0b"s);
    // Half an emoji (JavaScript's slice) becomes U+FFFD and spoils nothing around it.
    CHECK(text(R"("x\ud83c")") == "x\xEF\xBF\xBD" && text(R"("\udf84y")") == "\xEF\xBF\xBDy");
    CHECK(text(R"("\ud83c\u0041")") == "\xEF\xBF\xBD\x41" && text(R"("\ud83c\n")") == "\xEF\xBF\xBD\n");

    for (const std::string_view bad : {""sv, " "sv, "nul"sv, "tru"sv, "True"sv, "01"sv, "-"sv, "+1"sv, ".5"sv, "1."sv, "1e"sv, "0x10"sv, "NaN"sv, "Infinity"sv,
             "-Infinity"sv, "1e999"sv, "-1e999"sv, "[1,]"sv, "[1 2]"sv, "[,]"sv, "{\"a\":1,}"sv, "{a:1}"sv, "{\"a\"}"sv, "{\"a\" 1}"sv, "{1:2}"sv, "["sv, "{"sv,
             "\""sv, "\"\\"sv, "\"\\x\""sv, "\"\\u12\""sv, "\"\\u12G4\""sv, "\"\\ud83c\\u12\""sv, "\"a\nb\""sv, "'a'"sv, "1 2"sv, "[] x"sv, "\"\xFF\""sv,
             "\"\xC0\x80\""sv, "\"\xED\xA0\x80\""sv, "\"\xF4\x90\x80\x80\""sv, "\"\xE2\x82\""sv, "\0"sv, "[1]\0"sv, "// c\n1"sv}) {
        CHECK_FOR(!Json::parse(bad), std::string(bad));
    }

    const auto nested = [](std::size_t depth) { return std::string(depth, '[') + std::string(depth, ']'); };
    CHECK(Json::parse(nested(32)) && !Json::parse(nested(33)));
    CHECK(!Json::parse(std::string(1000000, '[')) && !Json::parse(std::string(1000000, '{')));
    std::string objects;
    for (int i = 0; i < 33; ++i) objects += "{\"a\":";
    CHECK(!Json::parse(objects + "1" + std::string(33, '}')));
    CHECK(!Json::parse("[1,2,3]", 6) && Json::parse("[1,2,3]", 7));
    CHECK(!Json::parse("\"" + std::string(Json::kMaxInput, 'a') + "\""));

    CHECK(!Json(kNaN).try_dump() && !Json(kInf).try_dump() && !Json(-kInf).try_dump());
    CHECK(Json::object({{"a", Json::array({1, kNaN})}}).dump().empty());
    CHECK(Json(kNaN).as_double(3) == 3);
    Json deep;
    for (int i = 0; i < 33; ++i) deep = Json::array({deep});
    CHECK(!deep.try_dump());

    CHECK(Json(0).dump() == "0" && Json(-0.0).dump() == "0" && Json(37).dump() == "37" && Json(0.1).dump() == "0.1" && Json(100000).dump() == "100000");
    for (const double v : {1.0 / 3, 1e300, -5e-324, 9007199254740993.0, 123456.789, 1e21}) {
        const auto again = Json::parse(Json(v).dump());
        CHECK(again && again->as_double() == v);
    }
    CHECK(Json(3e9).as_int(5) == 5 && Json(-2147483648.0).as_int() == std::numeric_limits<int>::min() && Json(2.9).as_int() == 2);
    CHECK(Json("text").is_string() && Json(true).is_bool() && Json(nullptr).is_null());

    Json built;
    built.set("b", true).set("a", "x");
    built.set("list", Json::array()).set("n", nullptr);
    CHECK(built.dump() == R"({"a":"x","b":true,"list":[],"n":null})");
    const auto twice = Json::parse(R"({"a":1,"a":2})");
    CHECK(twice && twice->size() == 1 && twice->get("a").as_int() == 2);
}

// MARK: homography

using Quad = std::array<Point2, 4>;      // tl, tr, br, bl

double worst_corner(const auto& matrix, double width, double height, const Quad& q) {
    const Quad from{{{0, 0}, {width, 0}, {width, height}, {0, height}}};
    double worst = 0;
    for (std::size_t i = 0; i < 4; ++i) {
        const Point2 p = apply(matrix, from[i].x, from[i].y);
        worst = std::max<double>(worst, std::hypot(p.x - q[i].x, p.y - q[i].y));
    }
    return worst;
}

/// The wall page as a real pinhole camera sees it: turned by yaw and pitch, `away` in front of the eye.
std::optional<Point2> project(double x, double y, double yaw, double pitch, double away) {
    const double cx = x * std::cos(yaw), cz = x * std::sin(yaw);
    const double py = y * std::cos(pitch) - cz * std::sin(pitch), pz = y * std::sin(pitch) + cz * std::cos(pitch) + away;
    if (pz <= 0.01) return std::nullopt;
    return Point2{960 + 900 * cx / pz, 540 + 900 * py / pz};
}

void test_homography() {
    constexpr double W = 1120, H = 560;
    const auto solve = [](const Quad& q) { return solve_homography(W, H, q[0], q[1], q[2], q[3]); };
    const auto exact = [](const Quad& q) { return solve_homography_exact(W, H, q[0], q[1], q[2], q[3]); };

    // The page's own rectangle: exactly the identity. Moved: translation in _41 _42 (row vectors), nowhere else.
    const Matrix4x4 identity;
    const auto same = solve({{{0, 0}, {W, 0}, {W, H}, {0, H}}});
    CHECK(same && std::equal(std::begin(same->m), std::end(same->m), std::begin(identity.m)));
    const auto placed = solve({{{100, 50}, {100 + W / 2, 50}, {100 + W / 2, 50 + H / 2}, {100, 50 + H / 2}}});
    CHECK(placed && placed->m[0] == 0.5f && placed->m[5] == 0.5f && placed->m[12] == 100.0f && placed->m[13] == 50.0f);
    CHECK(placed && placed->m[3] == 0.0f && placed->m[7] == 0.0f && placed->m[15] == 1.0f && placed->m[10] == 1.0f);

    // In double the corners come back within 1e-9 px. DirectComposition takes floats, whose rounding alone costs
    // some 5e-4 px at these coordinates.
    const std::array<Quad, 4> quads{{
        {{{212.5, 130.25}, {1403.75, 88.5}, {1377.25, 801.125}, {240, 690.75}}},
        {{{-300, -200}, {900, 100}, {880, 640}, {-420, 1100}}},
        {{{1500, 200}, {400, 260}, {420, 700}, {1520, 790}}},                    // mirrored, still in front
        {{{800, 100}, {1200, 500}, {780, 930}, {390, 480}}},                     // turned by 45 degrees
    }};
    for (const Quad& q : quads) {
        const auto d = exact(q);
        const auto f = solve(q);
        CHECK(d && worst_corner(*d, W, H, q) < 1e-9);
        CHECK(f && worst_corner(*f, W, H, q) < 2e-3);
        // Perspective is asymmetric: the divisor must sit in the fourth column, not the fourth row.
        CHECK(f && f->m[2] == 0 && f->m[6] == 0 && f->m[8] == 0 && f->m[9] == 0 && f->m[11] == 0 && f->m[14] == 0);
    }

    // A real camera: not only corners but every inner point must match the projection.
    double worst_exact = 0, worst_float = 0;
    int solved = 0;
    for (int yaw = -70; yaw <= 70; yaw += 10) {
        for (int pitch = -40; pitch <= 40; pitch += 10) {
            const auto at = [&](double u, double v) {
                return project((u - 0.5) * 4, (v - 0.5) * 2, yaw * 0.0174532925, pitch * 0.0174532925, 5.0);
            };
            const auto tl = at(0, 0), tr = at(1, 0), br = at(1, 1), bl = at(0, 1);
            if (!tl || !tr || !br || !bl) continue;
            const auto d = solve_homography_exact(W, H, *tl, *tr, *br, *bl);
            const auto f = solve_homography(W, H, *tl, *tr, *br, *bl);
            CHECK(d && f);
            if (!d || !f) continue;
            ++solved;
            for (int i = 0; i <= 8; ++i) {
                for (int j = 0; j <= 8; ++j) {
                    const auto want = at(i / 8.0, j / 8.0);
                    if (!want) continue;
                    const Point2 a = apply(*d, W * i / 8.0, H * j / 8.0), b = apply(*f, W * i / 8.0, H * j / 8.0);
                    worst_exact = std::max<double>(worst_exact, std::hypot(a.x - want->x, a.y - want->y));
                    worst_float = std::max<double>(worst_float, std::hypot(b.x - want->x, b.y - want->y));
                }
            }
        }
    }
    CHECK(solved == 15 * 9);
    CHECK(worst_exact < 1e-4);
    CHECK(worst_float < 2e-3);
    std::printf("  homography: worst error %.1e px in double, %.1e px as float matrix\n", worst_exact, worst_float);

    const Quad good = quads[0];
    for (const double bad : {0.0, -1.0, kNaN, kInf}) {
        CHECK(!solve_homography(bad, H, good[0], good[1], good[2], good[3]));
        CHECK(!solve_homography(W, bad, good[0], good[1], good[2], good[3]));
    }
    for (std::size_t i = 0; i < 4; ++i) {
        for (const double bad : {kNaN, kInf, -kInf}) {
            Quad q = good; q[i].x = bad; CHECK(!solve(q));
            q = good; q[i].y = bad; CHECK(!solve(q));
        }
    }
    CHECK(!solve({{{5, 5}, {5, 5}, {5, 5}, {5, 5}}}));                               // a point
    CHECK(!solve({{{0, 0}, {100, 100}, {200, 200}, {300, 300}}}));                   // a line
    CHECK(!solve({{{0, 0}, {100, 0}, {100, 100}, {50, 0}}}));                        // three corners on a line
    CHECK(!solve({{{0, 0}, {100, 0}, {0, 100}, {100, 100}}}));                       // crossed like a bow tie
    CHECK(!solve({{{0, 0}, {100, 0}, {20, 20}, {0, 100}}}));                         // a dent: one corner behind the camera
    CHECK(!solve({{{1e200, 0}, {-1e200, 5}, {3, 1e200}, {4, -1e200}}}));
}

// MARK: HTTP

constexpr std::uint16_t kPort = 49321;

HttpRequest get(const std::string& target, const std::string& more = {}, const std::string& start = "GET ", const std::string& version = " HTTP/1.1") {
    return parse_http_request(start + target + version + "\r\nHost: 127.0.0.1:49321\r\n" + more + "\r\n", kPort);
}

std::string hex(const auto& bytes) {
    std::string out;
    for (const std::uint8_t b : bytes) { out += "0123456789abcdef"[b >> 4U]; out += "0123456789abcdef"[b & 15U]; }
    return out;
}

void test_http() {
    CHECK(constant_time_equal("", "") && constant_time_equal("abc", "abc"));
    CHECK(!constant_time_equal("abd", "abc") && !constant_time_equal("ab", "abc") && !constant_time_equal("abcd", "abc") && !constant_time_equal("", "abc"));
    CHECK(!constant_time_equal("abc\0"sv, "abc"));

    // RFC 3174 and RFC 6455 vectors.
    CHECK(hex(sha1("abc")) == "a9993e364706816aba3e25717850c26c9cd0d89d");
    CHECK(hex(sha1("")) == "da39a3ee5e6b4b0d3255bfef95601890afd80709");
    CHECK(hex(sha1("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")) == "84983e441c3bd26ebaae4aa1f95129e5e54670f1");
    CHECK(hex(sha1(std::string(1000000, 'a'))) == "34aa973cd4c4daa4f61eeb2bdbad27316534016f");
    const auto b64 = [](std::string_view s) { const std::vector<std::uint8_t> v(s.begin(), s.end()); return base64_encode(v); };
    CHECK(b64("").empty() && b64("f") == "Zg==" && b64("fo") == "Zm8=" && b64("foo") == "Zm9v" && b64("foobar") == "Zm9vYmFy");
    CHECK(ws_accept_key("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");

    const auto page = get("/arcade/");
    CHECK(page.ok() && page.path == "index.html" && page.content_type == "text/html; charset=utf-8" && page.keep_alive && !page.head_only());
    const auto script = get("/arcade/js/house-part1.js?v=3");
    CHECK(script.ok() && script.path == "js/house-part1.js" && script.content_type == "text/javascript; charset=utf-8");
    const auto song = get("/arcade/music/%E9%9B%AA%20song.M4A", {}, "HEAD ");
    CHECK(song.ok() && song.path == "music/雪 song.M4A" && song.content_type == "audio/mp4" && song.head_only());

    const auto status = [](std::string_view block) { return parse_http_request(block, kPort).status; };
    CHECK(status("GET /arcade/ HTTP/1.1\r\nHost: 127.0.0.1:49321") == 200);
    for (const std::string_view host : {""sv, "Host: 127.0.0.1\r\n"sv, "Host: 127.0.0.1:49322\r\n"sv, "Host: localhost:49321\r\n"sv, "Host: evil.example\r\n"sv,
             "Host: 127.0.0.1:49321.evil.example\r\n"sv, "Host: 127.0.0.1:49321\r\nHost: 127.0.0.1:49321\r\n"sv, "Host: 127.0.0.1:49321\r\nHost: evil\r\n"sv}) {
        CHECK_FOR(status("GET /arcade/ HTTP/1.1\r\n" + std::string(host) + "\r\n") == 403, std::string(host));
    }
    const std::string host = "Host: 127.0.0.1:49321\r\n";
    CHECK(status("POST /arcade/ HTTP/1.1\r\n" + host + "\r\n") == 405 && status("get /arcade/ HTTP/1.1\r\n" + host + "\r\n") == 405);
    for (const std::string& line : {""s, "GET"s, "GET /arcade/"s, "GET /arcade/ HTTP/2.0"s, "GET /arcade/ HTTP/1.1 x"s, "GET  /arcade/ HTTP/1.1"s,
             " GET /arcade/ HTTP/1.1"s, "GET /arcade/a b HTTP/1.1"s, "GET /arcade/\nX HTTP/1.1"s}) {
        CHECK_FOR(status(line + "\r\n" + host + "\r\n") == 400, line);
    }
    for (const std::string& field : {"broken"s, " folded: x"s, "Name : x"s, ": x"s, "A: b\nHost: evil"s, "A: b\rc"s, "A: "s + '\0'}) {
        CHECK_FOR(status("GET /arcade/ HTTP/1.1\r\n" + host + field + "\r\n\r\n") == 400, field);
    }
    CHECK(get("/arcade/", "X: " + std::string(20000, 'a') + "\r\n").status == 431);
    CHECK(http_header_length("GET / HTTP/1.1\r\nA: b\r\n\r\nrest") == 24 && http_header_length("GET / HTTP/1.1\r\n") == 0);

    for (const char* bad : {"/", "/index.html", "/arcade", "/ARCADE/index.html", "/arcade/../secret.js", "/arcade/js/../../secret.js", "/arcade/%2e%2e/secret.js",
             "/arcade/%2E%2E%2Fsecret.js", "/arcade/.%2e/secret.js", "/arcade/..%5csecret.js", "/arcade/..\\secret.js", "/arcade/js%5Ca.js", "/arcade/.git/config.js",
             "/arcade/.env.js", "/arcade/js/.hidden.js", "/arcade/%2ehidden.js", "/arcade/./index.html", "/arcade//index.html", "/arcade/js/", "/arcade/a%00.js", "/arcade/a%0a.js",
             "/arcade/a%7f.js", "/arcade/a%c2%85.js", "/arcade/a%2.js", "/arcade/a%zz.js", "/arcade/a%", "/arcade/%ff.js", "/arcade/%c0%ae%c0%ae/a.js",
             "/arcade/C:/Windows/a.js", "/arcade/index.html::$DATA", "/arcade/index.html:x.js", "/arcade/con.js", "/arcade/js/NUL.html", "/arcade/com1.js",
             "/arcade/LPT%C2%B9.js", "/arcade/a.js.", "/arcade/a.js%20", "/arcade/dir./a.js", "/arcade/a*.js", "/arcade/tool.exe", "/arcade/README", "/arcade/notes.md",
             "http://127.0.0.1:49321/arcade/index.html"}) {
        CHECK_FOR(get(bad).status == 404, bad);
    }
    for (const char* fine : {"/arcade/console.js", "/arcade/com.js", "/arcade/com10.js", "/arcade/a..b.js", "/arcade/%252e%252e.js", "/arcade/nullable/a.css"}) {
        CHECK_FOR(get(fine).ok(), fine);
    }

    CHECK(!get("/arcade/", "Connection: close\r\n").keep_alive && !get("/arcade/", "connection: Upgrade , CLOSE\r\n").keep_alive);
    CHECK(get("/arcade/", "Connection: keep-alive\r\nContent-Length: 0\r\n").keep_alive);
    CHECK(!get("/arcade/", "Content-Length: 5\r\n").keep_alive && !get("/arcade/", "Transfer-Encoding: chunked\r\n").keep_alive);
    CHECK(!get("/arcade/", {}, "GET ", " HTTP/1.0").keep_alive && get("/arcade/none.exe").keep_alive);

    CHECK(mime_type("a.b.CSS") == "text/css; charset=utf-8" && mime_type("x.woff2") == "font/woff2" && mime_type("dir.js/file").empty() && mime_type("js").empty());
    const std::string head = build_http_response_head(200, "text/css; charset=utf-8", 12, true);
    CHECK(head.starts_with("HTTP/1.1 200 OK\r\nContent-Type: text/css; charset=utf-8\r\nContent-Length: 12\r\nConnection: keep-alive\r\n") && head.ends_with("\r\n\r\n"));
    CHECK(build_http_response_head(405, {}, 0, false).find("Allow: GET, HEAD\r\n") != std::string::npos);

    // The Shared TV socket.
    const std::string secret(64, 'a'), key = "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n", version = "Sec-WebSocket-Version: 13\r\n";
    const std::string origin = "Origin: http://127.0.0.1:49321\r\n", upgrade = "Upgrade: WebSocket\r\nConnection: keep-alive, Upgrade\r\n";
    const std::string target = "/tv-stream?token=" + secret, all = origin + upgrade + key + version;
    const auto tv = [&](const std::string& to, const std::string& fields) { return check_tv_upgrade(get(to, fields), kPort, secret); };
    const auto open = tv(target, all);
    CHECK(open.status == 101 && open.response.find("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n") != std::string::npos);
    CHECK(get(target).tv_stream && get(target).tv_token == secret && get("/tv-stream?a=1&token=%61b&c").tv_token == "ab");
    CHECK(!get("/tv-stream").tv_token && !get(target + "&token=b").tv_token && !get("/tv-stream?token=%zz").tv_token);
    CHECK(tv("/tv-stream", all).status == 403 && tv("/tv-stream?token=", all).status == 403 && tv(target + "a", all).status == 403);
    CHECK(tv(target, upgrade + key + version).status == 403);
    CHECK(tv(target, "Origin: https://evil.example\r\n" + upgrade + key + version).status == 403);
    CHECK(tv(target, "Origin: null\r\n" + upgrade + key + version).status == 403 && tv(target, origin + all).status == 403);
    CHECK(tv(target, origin + key + version).status == 400 && tv(target, origin + upgrade + version).status == 400);
    CHECK(tv(target, origin + upgrade + "Sec-WebSocket-Key: short\r\n" + version).status == 400);
    CHECK(tv(target, origin + upgrade + key).status == 426 && tv(target, origin + upgrade + key + "Sec-WebSocket-Version: 8\r\n").status == 426);
    CHECK(check_tv_upgrade(get(target, all, "HEAD "), kPort, secret).status == 400);
    CHECK(check_tv_upgrade(get("/tv-stream?token=", all), kPort, "").status == 403);           // no secret, no entry
}

// MARK: WebSocket frames

using Bytes = std::vector<std::uint8_t>;

/// A client frame; `form` forces a length encoding (0 picks the shortest).
Bytes client_frame(unsigned first, const Bytes& body, int form = 0, bool masked = true) {
    Bytes out{static_cast<std::uint8_t>(first)};
    const std::uint64_t size = body.size();
    if (form == 0) form = size < 126 ? 7 : size < 65536 ? 16 : 64;
    const unsigned mark = masked ? 0x80U : 0U;
    if (form == 7) out.push_back(static_cast<std::uint8_t>(mark | size));
    else {
        out.push_back(static_cast<std::uint8_t>(mark | (form == 16 ? 126U : 127U)));
        for (int shift = form - 8; shift >= 0; shift -= 8) out.push_back(static_cast<std::uint8_t>((size >> shift) & 0xFFU));
    }
    const std::array<std::uint8_t, 4> mask{0x37, 0xFA, 0x21, 0x3D};
    if (masked) out.insert(out.end(), mask.begin(), mask.end());
    for (std::size_t i = 0; i < body.size(); ++i) out.push_back(static_cast<std::uint8_t>(masked ? body[i] ^ mask[i & 3U] : body[i]));
    return out;
}

void test_websocket() {
    using State = WsClientFrame::State;
    const auto parse = [](const Bytes& b) { return parse_ws_client_frame(b.data(), b.size()); };
    const auto refused = [&](const Bytes& b, int code) { const auto f = parse(b); return f.state == State::invalid && f.close_code == code; };

    // RFC 6455, 5.7: a masked "Hello".
    const Bytes hello{0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58};
    const auto f = parse(hello);
    CHECK(f.state == State::frame && f.opcode == 1 && f.fin && f.consumed == hello.size() && std::string(f.payload.begin(), f.payload.end()) == "Hello");
    for (std::size_t n = 0; n < hello.size(); ++n) CHECK(parse_ws_client_frame(hello.data(), n).state == State::incomplete);
    CHECK(parse_ws_client_frame(nullptr, 0).state == State::incomplete);
    Bytes two = hello;
    two.insert(two.end(), hello.begin(), hello.end());
    CHECK(parse(two).consumed == hello.size());

    for (const std::size_t size : {std::size_t{0}, std::size_t{125}, std::size_t{126}, std::size_t{4000}, std::size_t{65535}, std::size_t{65536}}) {
        Bytes body(size);
        for (std::size_t i = 0; i < size; ++i) body[i] = static_cast<std::uint8_t>((i * 7) & 0xFFU);
        const Bytes wire = client_frame(0x82, body);
        const auto got = parse(wire);
        CHECK(got.state == State::frame && got.payload == body && got.consumed == wire.size());
    }
    CHECK(refused(client_frame(0x82, Bytes(65537)), 1009));
    CHECK(refused({0x82, 0xFF, 0, 0, 0, 1, 0, 0, 0, 0}, 1009));                      // refused before 4 GB arrive
    CHECK(refused({0x82, 0xFF, 0x80, 0, 0, 0, 0, 0, 0, 0}, 1002));                   // 64-bit length with its top bit set
    CHECK(refused(client_frame(0x81, Bytes(5), 0, false), 1002));                    // not masked
    CHECK(refused(client_frame(0x81, Bytes(5), 16), 1002) && refused(client_frame(0x81, Bytes(125), 16), 1002));
    CHECK(refused(client_frame(0x81, Bytes(5), 64), 1002) && refused(client_frame(0x81, Bytes(65535), 64), 1002));
    for (const unsigned rsv : {0x40U, 0x20U, 0x10U}) CHECK(refused(client_frame(0x81U | rsv, Bytes(1)), 1002));
    for (unsigned op = 0; op < 16; ++op) {
        const bool known = op <= 2 || (op >= 8 && op <= 10);
        CHECK((parse(client_frame(0x80U | op, Bytes(2))).state == State::frame) == known);
    }
    CHECK(refused(client_frame(0x09, Bytes(1)), 1002) && refused(client_frame(0x08, {}), 1002));      // a control frame in pieces
    CHECK(refused(client_frame(0x89, Bytes(126)), 1002) && parse(client_frame(0x89, Bytes(125))).state == State::frame);
    CHECK(refused(client_frame(0x88, Bytes(1)), 1002) && parse(client_frame(0x88, {})).state == State::frame);
    const auto part = parse(client_frame(0x01, Bytes(3)));
    CHECK(part.state == State::frame && !part.fin);

    CHECK(build_ws_server_frame(0xA, nullptr, 0) == (Bytes{0x8A, 0x00}));
    const Bytes body(300, 7);
    const Bytes wire = build_ws_server_frame(0x2, body.data(), body.size());
    CHECK(wire.size() == 304 && wire[0] == 0x82 && wire[1] == 126 && wire[2] == 1 && wire[3] == 44);
    CHECK(build_ws_server_frame(2, body.data(), 125).size() == 127 && build_ws_server_frame(2, body.data(), 126).size() == 130);
    const Bytes big(70000, 9);
    const Bytes jpeg = build_tv_jpeg_frame(big.data(), big.size());
    CHECK(jpeg.size() == 10 + 1 + big.size() && jpeg[1] == 127 && jpeg[7] == 0x01 && jpeg[8] == 0x11 && jpeg[9] == 0x71 && jpeg[10] == 0x01 && jpeg[11] == 9);
    const Bytes pcm{1, 2, 3, 4};
    CHECK(build_tv_pcm_frame(48000, pcm.data(), pcm.size()) == (Bytes{0x82, 9, 0x02, 0x80, 0xBB, 0, 0, 1, 2, 3, 4}));
    CHECK(build_ws_close_frame(1001) == (Bytes{0x88, 2, 0x03, 0xE9}));
}

// MARK: the acoustic stage

constexpr double kTwoPi = 6.283185307179586;

/// The generator behind kGolden.
struct Noise {
    std::uint32_t state = 12345;
    float next() {
        state = state * 1664525U + 1013904223U;
        return static_cast<float>(state >> 8U) / 8388608.0f - 1.0f;
    }
};

struct Ears { std::vector<float> l, r; };

/// Runs `frames` of a signal (frame -> {left, right}) through the stage in device-sized blocks.
Ears play(WallStageDSP& dsp, int frames, auto&& signal, int block = 480) {
    Ears out;
    std::vector<float> in(static_cast<std::size_t>(block) * 2), to(in.size());
    for (int done = 0; done < frames; done += block) {
        for (int n = 0; n < block; ++n) {
            const auto [l, r] = signal(done + n);
            in[static_cast<std::size_t>(n) * 2] = static_cast<float>(l);
            in[static_cast<std::size_t>(n) * 2 + 1] = static_cast<float>(r);
        }
        dsp.process_interleaved(in.data(), 2, to.data(), block);
        for (std::size_t n = 0; n < to.size(); n += 2) { out.l.push_back(to[n]); out.r.push_back(to[n + 1]); }
    }
    return out;
}

double rms(const std::vector<float>& v, std::size_t from) {
    double sum = 0;
    for (std::size_t i = from; i < v.size(); ++i) sum += static_cast<double>(v[i]) * static_cast<double>(v[i]);
    return std::sqrt(sum / static_cast<double>(v.size() - from));
}

bool sane(const Ears& e) {
    return std::all_of(e.l.begin(), e.l.end(), [](float v) { return std::isfinite(v) && std::abs(v) <= 0.892f; })
        && std::all_of(e.r.begin(), e.r.end(), [](float v) { return std::isfinite(v) && std::abs(v) <= 0.892f; });
}

/// By how many samples the right ear hears the same sound later than the left.
int right_ear_lag(const Ears& e, int from) {
    int best = 0;
    double most = -1;
    for (int lag = -60; lag <= 60; ++lag) {
        double sum = 0;
        for (int i = from; i < static_cast<int>(e.l.size()) - 60; ++i) {
            sum += static_cast<double>(e.l[static_cast<std::size_t>(i)]) * static_cast<double>(e.r[static_cast<std::size_t>(i + lag)]);
        }
        if (sum > most) { most = sum; best = lag; }
    }
    return best;
}

/// RMS of 16 blocks of 512 frames, left and right, printed by the Swift original (48 kHz, 0.5 * Noise). When the
/// original changes, take these again from there.
struct Golden {
    const char *preset, *device, *depth, *mode;
    bool hall;
    double yaw;
    std::array<double, 32> rms;
};
const std::array<Golden, 4> kGolden{{
    {"cinema", "airpods", "wide", "headphones", false, 0.7,
     {0.016756, 0.008664, 0.048685, 0.026535, 0.085108, 0.063242, 0.120872, 0.092610,
      0.155885, 0.118825, 0.195439, 0.135085, 0.203359, 0.145802, 0.197218, 0.150613,
      0.196950, 0.146860, 0.192125, 0.149090, 0.201220, 0.154677, 0.196327, 0.150925,
      0.192332, 0.138614, 0.193305, 0.141055, 0.196101, 0.146144, 0.206199, 0.141276}},
    {"night", "macbook", "imax", "headphones", true, -1.2,
     {0.010386, 0.037712, 0.025362, 0.086174, 0.052174, 0.130811, 0.075936, 0.181413,
      0.097578, 0.217415, 0.121786, 0.270755, 0.120989, 0.276079, 0.117405, 0.268339,
      0.122584, 0.268559, 0.121152, 0.262155, 0.124336, 0.260026, 0.113989, 0.262453,
      0.121600, 0.257026, 0.121048, 0.268062, 0.122971, 0.261805, 0.118676, 0.252517}},
    {"studio", "overear", "natural", "headphones", false, 0.0,
     {0.030645, 0.032558, 0.084732, 0.085916, 0.133946, 0.135838, 0.171767, 0.178455,
      0.222946, 0.223221, 0.268673, 0.258097, 0.258476, 0.263499, 0.258628, 0.263970,
      0.258870, 0.262587, 0.262262, 0.287394, 0.275207, 0.264149, 0.287487, 0.284136,
      0.271786, 0.267442, 0.276363, 0.281896, 0.279754, 0.276964, 0.298383, 0.281188}},
    {"hifi", "flat", "wide", "speakers", false, 0.0,
     {0.030220, 0.032201, 0.080811, 0.084385, 0.137983, 0.140599, 0.191358, 0.187986,
      0.242720, 0.239882, 0.304540, 0.296073, 0.310261, 0.296922, 0.304249, 0.306200,
      0.307321, 0.303269, 0.308844, 0.311853, 0.306704, 0.302600, 0.310603, 0.312951,
      0.309008, 0.303790, 0.307513, 0.304858, 0.304870, 0.304316, 0.311236, 0.312774}},
}};

void test_dsp_golden() {
    double worst = 0;
    for (const Golden& g : kGolden) {
        WallStageRequest q;
        q.preset = g.preset; q.device = g.device; q.depth = g.depth; q.mode = g.mode; q.hall = g.hall; q.yaw = g.yaw;
        WallStageDSP dsp(48000, true, q);
        Noise noise;
        const Ears e = play(dsp, 16 * 512, [&](int) { const float l = noise.next() * 0.5f, r = noise.next() * 0.5f; return std::pair(l, r); }, 512);
        for (std::size_t block = 0; block < 16; ++block) {
            for (std::size_t side = 0; side < 2; ++side) {
                const auto& ear = side == 0 ? e.l : e.r;
                const std::vector<float> part(ear.begin() + static_cast<std::ptrdiff_t>(block * 512), ear.begin() + static_cast<std::ptrdiff_t>(block * 512 + 512));
                const double want = g.rms[block * 2 + side];
                worst = std::max<double>(worst, std::abs(rms(part, 0) - want) / want);
            }
        }
    }
    CHECK_FOR(worst < 0.001, std::to_string(worst));
    std::printf("  stage: within %.4f %% of the Swift original\n", worst * 100);
}

void test_dsp_safety() {
    float loudest = 0;
    for (const char* preset : {"cinema", "studio", "hifi", "vocal", "night"}) {
        for (const char* device : {"flat", "airpods", "overear", "macbook"}) {
            for (const bool hall : {false, true}) {
                for (const char* mode : {"headphones", "speakers"}) {
                    WallStageRequest q;
                    q.preset = preset; q.device = device; q.hall = hall; q.mode = mode; q.depth = "imax"; q.yaw = 0.6;
                    const std::string name = std::string(preset) + "/" + device + (hall ? "/hall/" : "/cinema/") + mode;
                    const auto run = [&](auto&& signal) {
                        WallStageDSP dsp(48000, true, q);
                        const Ears e = play(dsp, 14400, signal);
                        CHECK_FOR(sane(e), name);
                        for (const float v : e.l) loudest = std::max<float>(loudest, std::abs(v));
                        return std::min<double>(rms(e.l, 7200), rms(e.r, 7200));
                    };
                    run([](int n) { const double v = n == 4800 ? 1.0 : 0.0; return std::pair(v, v); });
                    CHECK_FOR(run([](int n) { const double v = 0.5 * std::sin(kTwoPi * 440 * n / 48000); return std::pair(v, v); }) > 0.02, name);
                    CHECK_FOR(run([](int n) { const double v = 0.5 * std::sin(kTwoPi * 1000 * n / 48000); return std::pair(v, -v); }) > 0.005, name);
                    Noise noise;
                    CHECK_FOR(run([&](int n) {
                        return std::pair(2.5 * std::sin(kTwoPi * 440 * n / 48000), n % 9600 < 4800 ? 2.5 * static_cast<double>(noise.next()) : 2.5);
                    }) > 0.1, name);
                }
            }
        }
    }
    CHECK(loudest > 0.5f && loudest <= 0.892f);

    // An impulse comes out as an impulse response: after the look-ahead, ringing on in the room, then gone.
    WallStageRequest q;
    WallStageDSP dsp(48000, true, q);
    const Ears e = play(dsp, 96000, [](int n) { const double v = n == 9600 ? 1.0 : 0.0; return std::pair(v, v); });
    const auto energy = [&](std::size_t from, std::size_t to) {
        double sum = 0;
        for (std::size_t i = from; i < to; ++i) sum += static_cast<double>(e.l[i]) * static_cast<double>(e.l[i]);
        return sum;
    };
    CHECK(energy(0, 9600 + 60) < 1e-20);
    CHECK(energy(9600 + 60, 9600 + 1000) > 1e-4);
    CHECK(energy(9600 + 4800, 9600 + 9600) > 1e-9);                                    // 100 to 200 ms: the diffuse tail
    CHECK(energy(9600 + 48000, 96000) < 1e-3 * energy(9600 + 4800, 9600 + 9600));

    // Broken samples, broken settings, odd rates, one or six channels, in place, no input.
    WallStageRequest odd;
    odd.yaw = kNaN; odd.x = kInf; odd.z = -kInf; odd.preset = "?"; odd.device = ""; odd.depth = "x";
    for (const double rate : {8000.0, 44100.0, 96000.0, 192000.0, 0.0, kNaN, 1e9}) {
        WallStageDSP rough(rate, true, odd);
        CHECK(sane(play(rough, 9600, [](int n) {
            const double v = n % 97 == 0 ? kNaN : n % 89 == 0 ? kInf : n % 83 == 0 ? 3e38 : 0.3 * std::sin(n * 0.05);
            return std::pair(v, -v);
        })));
        // It recovers: a second later (the limiter lets go in 120 ms) it sounds like a stage that never heard any of that.
        const auto calm = [](int n) { const double v = 0.3 * std::sin(n * 0.05); return std::pair(v, v); };
        WallStageDSP clean(rate, true, odd);
        const int second = static_cast<int>(clean.rate());
        const Ears after = play(rough, second, calm), fresh = play(clean, second, calm);
        const std::size_t late = after.l.size() * 4 / 5;
        const double got = rms(after.l, late), want = rms(fresh.l, late);
        CHECK_FOR(sane(after) && want > 0.01 && std::abs(got / want - 1) < 0.02, std::to_string(rate) + ": " + std::to_string(got / want));
    }
    WallStageDSP a(48000, true, q), b(48000, true, q), c(48000, true, q);
    std::vector<float> stereo(960), six(2880), mono(480), out_a(960), out_b(960), in_place;
    Noise noise;
    for (std::size_t n = 0; n < 480; ++n) {
        mono[n] = noise.next() * 0.4f;
        stereo[n * 2] = stereo[n * 2 + 1] = six[n * 6] = six[n * 6 + 1] = mono[n];
        six[n * 6 + 2] = 1.0f;                                                       // must be ignored
    }
    for (int i = 0; i < 20; ++i) {
        in_place = stereo;
        a.process_interleaved(six.data(), 6, out_a.data(), 480);
        b.process_interleaved(mono.data(), 1, out_b.data(), 480);
        c.process_interleaved(in_place.data(), 2, in_place.data(), 480);
    }
    CHECK(out_a == out_b && out_a == in_place && *std::max_element(out_a.begin(), out_a.end()) > 0.05f);
    std::fill(out_a.begin(), out_a.end(), 5.0f);
    a.process_interleaved(nullptr, 2, out_a.data(), 480);
    CHECK(std::all_of(out_a.begin(), out_a.end(), [](float v) { return v == 0.0f; }));
    a.process_interleaved(stereo.data(), 2, out_a.data(), 0);
    CHECK(a.read().inputs == 21);
}

void test_dsp_space() {
    // The same mono noise in both channels, the stage in front: turning the head moves it to one ear.
    const auto listen = [](double yaw, bool hall) {
        WallStageRequest q;
        q.yaw = yaw; q.depth = "natural"; q.preset = "vocal"; q.hall = hall;
        WallStageDSP dsp(48000, true, q);
        Noise noise;
        return play(dsp, 24000, [&](int) { const float v = noise.next() * 0.2f; return std::pair(v, v); });
    };
    const auto tilt = [](const Ears& e) { return 20 * std::log10(rms(e.l, 9600) / rms(e.r, 9600)); };      // + louder left
    for (const bool hall : {false, true}) {
        const Ears ahead = listen(0, hall), right = listen(1.5708, hall), left = listen(-1.5708, hall);
        CHECK_FOR(std::abs(tilt(ahead)) < 1.0, std::to_string(tilt(ahead)));
        CHECK_FOR(tilt(right) > 3.0, std::to_string(tilt(right)));                    // turned right: the screen is on the left
        CHECK_FOR(tilt(left) < -3.0, std::to_string(tilt(left)));
        const int lag_right = right_ear_lag(right, 9600), lag_left = right_ear_lag(left, 9600);
        CHECK_FOR(lag_right >= 12 && lag_right <= 36, std::to_string(lag_right));     // up to 0.66 ms around the head
        CHECK_FOR(lag_left <= -12 && lag_left >= -36, std::to_string(lag_left));
        std::printf("  space (%s): %.1f dB and %d samples between the ears at 90 degrees\n", hall ? "hall" : "cinema", tilt(right), lag_right);
    }

    // Settings arrive while it plays: the picture moves without a click.
    WallStageRequest q;
    WallStageDSP dsp(48000, true, q);
    const auto tone = [](int n) { const double v = 0.3 * std::sin(kTwoPi * 440 * n / 48000); return std::pair(v, v); };
    play(dsp, 24000, tone);
    q.yaw = 1.5708;
    dsp.set(q);
    const Ears moved = play(dsp, 48000, tone);
    CHECK(rms(moved.l, 24000) > 1.2 * rms(moved.r, 24000));
    float jump = 0;
    for (std::size_t i = 1; i < moved.l.size(); ++i) jump = std::max<float>(jump, std::abs(moved.l[i] - moved.l[i - 1]));
    CHECK_FOR(jump < 0.1f, std::to_string(jump));
}

void test_dsp_meters() {
    WallStageRequest q;
    WallStageDSP dsp(48000, true, q);
    CHECK(dsp.read().callbacks == 0);
    // Left only: left lights, right stays dark, and the difference reaches the side and rear feeds.
    play(dsp, 24000, [](int n) { return std::pair(0.5 * std::sin(kTwoPi * 1000 * n / 48000), 0.0); });
    auto m = dsp.read();
    CHECK(m.callbacks == 50 && m.inputs == 50);
    CHECK(std::abs(m.peak - 0.5f) < 0.01f && std::abs(m.levels[0] - 0.3536f) < 0.01f && m.levels[1] < 1e-6f);
    CHECK(m.levels[2] > 0.05f && m.levels[4] > 0.05f && m.levels[5] > 0.05f && m.levels[7] > 0.1f && m.levels[8] < 1e-6f);
    // Every level lives; reading empties them.
    Noise noise;
    play(dsp, 24000, [&](int n) {
        const double low = 0.4 * std::sin(kTwoPi * 50 * n / 48000);
        const float l = noise.next() * 0.3f, r = noise.next() * 0.3f;
        return std::pair(low + static_cast<double>(l), low + static_cast<double>(r));
    });
    m = dsp.read();
    for (const float v : m.levels) CHECK(std::isfinite(v) && v > 0.01f);
    CHECK(m.levels[3] > 0.2f);
    const auto empty = dsp.read();
    CHECK(empty.peak == 0 && std::all_of(empty.levels.begin(), empty.levels.end(), [](float v) { return v == 0; }) && empty.callbacks == m.callbacks);

    q.hall = true;
    CHECK(WallStageDSP::page_levels(m, q)[4] == m.levels[7] && WallStageDSP::page_levels(m, q)[2] == 0);
    q.hall = false;
    CHECK(WallStageDSP::page_levels(m, q)[4] == m.levels[4] && WallStageDSP::page_levels(m, q)[6] == m.levels[6]);

    // A probe hears but never sounds, whatever was in the buffer before.
    WallStageDSP probe(48000, false, q);
    std::vector<float> in(960, 0.0f), out(960, 1.0f);
    probe.process_interleaved(in.data(), 2, out.data(), 480);
    CHECK(probe.read().peak == 0);
    in[101] = -0.25f;
    std::fill(out.begin(), out.end(), 1.0f);
    probe.process_interleaved(in.data(), 2, out.data(), 480);
    probe.process_interleaved(in.data(), 2, nullptr, 480);
    CHECK(std::all_of(out.begin(), out.end(), [](float v) { return v == 0.0f; }));
    CHECK(probe.read().peak == 0.25f);
}

/// Settings and meters cross over while the audio side runs flat out.
void test_dsp_threads() {
    WallStageDSP dsp(48000, true, WallStageRequest{});
    std::atomic<bool> stop{false};
    std::thread control([&] {
        WallStageRequest q;
        for (int i = 0; !stop.load(); ++i) {
            q.yaw = std::sin(i * 0.01) * 3; q.x = i % 7; q.hall = i % 400 < 200; q.preset = i % 2 == 0 ? "night" : "hifi";
            dsp.set(q);
            const auto m = dsp.read();
            if (!std::all_of(m.levels.begin(), m.levels.end(), [](float v) { return std::isfinite(v); })) break;
        }
    });
    const Ears e = play(dsp, 96000, [](int n) { const double v = 0.8 * std::sin(n * 0.03); return std::pair(v, v); }, 128);
    stop.store(true);
    control.join();
    CHECK(sane(e) && rms(e.l, 48000) > 0.01);
    CHECK(WallStageRequest::is_device("airpods") && !WallStageRequest::is_device("AirPods") && !WallStageRequest::is_mode("bypass"));
    CHECK(WallStageRequest::is_preset("night") && WallStageRequest::is_depth("imax") && WallStageRequest::is_source("netease"));
}

// MARK: injected scripts

void test_scripts() {
    const auto has = [](std::string_view script, std::string_view part) { return script.find(part) != std::string_view::npos; };
    const std::string bridge = make_house_bridge_script("0123abcd", true);
    CHECK(has(bridge, "platform: 'windows'") && has(bridge, "tvToken: \"0123abcd\"") && has(bridge, "audioStage: true") && has(bridge, "window.top !== window"));
    CHECK(has(make_house_bridge_script("x", false), "audioStage: false") && has(make_house_bridge_script("a\"});evil(", true), R"("a\"});evil(")"));
    CHECK(has(kMediaReporterScript, "__houseMsg: 'media'") && has(kMediaReporterScript, "const pick = ") && has(kMediaReporterScript, R"(/^\d{15,22}$/)"));
    CHECK(has(kTvAudioTapScript, "__houseMsg: 'tvAudio'") && has(kTvAudioTapScript, "const pick = ") && has(kTvAudioTapScript, "'__houseTvTap'"));
    const std::string fill = make_wall_fill_script(true, false);
    CHECK(has(fill, "const active = true;\n  const isParked = false;"));
    for (const std::string_view part : {"ytp-chrome-bottom"sv, "bpx-player-sending-bar"sv, ".watch-video"sv, ".iqp-player"sv, ".xgplayer"sv, "/api/song/lyric?id="sv,
             "window.__houseNeteaseLrc = "sv, "window.__houseNeteaseVinyl = "sv, "__houseMsg: 'stereoMeta'"sv, "正在加载歌词"sv}) {
        CHECK_FOR(has(fill, part), std::string(part));
    }
    for (const std::string_view script : {std::string_view(bridge), std::string_view(kMediaReporterScript), std::string_view(kTvAudioTapScript), std::string_view(fill)}) {
        CHECK(!has(script, "messageHandlers") && has(script, "chrome"));
    }
    CHECK(kDockedEscapeScript.starts_with("(window.houseNet?.handleEscape?.() || (window.houseStudy?.isOpen?.()"));

    CHECK(make_wall_key_script("ArrowLeft", 37).ends_with("})(\"ArrowLeft\", 37);\n") && !make_wall_key_script("ArrowDown", 40).empty());
    CHECK(make_wall_key_script("Enter", 13).empty() && make_wall_key_script("ArrowLeft", 13).empty() && make_wall_key_script("ArrowLeft\");evil(\"", 37).empty()
          && make_wall_key_script("", 0).empty() && make_wall_key_script("arrowleft", 37).empty());
    CHECK(make_sync_media_script("seekTo", 12.5).ends_with("})(\"seekTo\", 12.5);\n") && make_sync_media_script("playVideo", kNaN).ends_with("(\"playVideo\", 0);\n"));
    CHECK(make_sync_media_script("evil()", 1).empty() && make_sync_media_script("seekTo", kNaN).empty() && make_sync_media_script("setPlaybackRate", kInf).empty());
    CHECK(make_sync_stereo_script("186016", true, 61.25, 240).ends_with("})(\"186016\", true, 61.25, 240);\n"));
    CHECK(make_sync_stereo_script("1');evil('", false, -5, kNaN).ends_with("})(\"\", false, 0, 0);\n"));
    CHECK(make_sync_stereo_script("12345678901234567", true, 1, 2).ends_with("})(\"\", true, 1, 2);\n"));
}

}  // namespace

int main() {
    const auto run = [](const char* name, void (*test)()) {
        const int before = failures;
        test();
        std::printf("%s %s\n", failures == before ? "ok  " : "FAIL", name);
    };
    run("json_mini", test_json);
    run("homography", test_homography);
    run("http_proto: requests", test_http);
    run("http_proto: WebSocket frames", test_websocket);
    run("wall_stage_dsp: matches the Swift original", test_dsp_golden);
    run("wall_stage_dsp: finite and below -1 dBTP", test_dsp_safety);
    run("wall_stage_dsp: space", test_dsp_space);
    run("wall_stage_dsp: meters and probe", test_dsp_meters);
    run("wall_stage_dsp: two threads", test_dsp_threads);
    run("wall_scripts", test_scripts);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures == 0 ? 0 : 1;
}
