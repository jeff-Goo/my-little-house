# The Windows shell. build-win.ps1 runs all of this; by hand, with Visual Studio's own CMake:
#   cmake -S desktop/win -B desktop/win/build/x64 -A x64
#   cmake --build desktop/win/build/x64 --config Release
cmake_minimum_required(VERSION 3.22)

# The C++ runtime is linked in: classmates never meet a missing VCRUNTIME140.dll.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
project(HouseDesktop LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# ---- Version: one number for the whole repository ------------------------------------------------------------------

set(house_version 1.0.2)
set(version_file "${CMAKE_CURRENT_SOURCE_DIR}/../../VERSION")
if(EXISTS "${version_file}")
  file(STRINGS "${version_file}" house_version LIMIT_COUNT 1)
  string(STRIP "${house_version}" house_version)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${version_file}")
endif()
if(NOT house_version MATCHES "^([0-9]+)\\.([0-9]+)\\.([0-9]+)$")
  message(FATAL_ERROR "VERSION must look like 1.0.2, not '${house_version}'")
endif()
set(house_version_csv "${CMAKE_MATCH_1},${CMAKE_MATCH_2},${CMAKE_MATCH_3},0")
# A header instead of /D: quotes in definitions do not survive every resource compiler.
file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/generated/house_version.h" @ONLY CONTENT [[
#pragma once
#define HOUSE_VERSION_STR "@house_version@"
#define HOUSE_VERSION_CSV @house_version_csv@
]])

# ---- Flags ---------------------------------------------------------------------------------------------------------

add_library(house_flags INTERFACE)
if(MSVC)
  set(cxx_flags
    /W4 /WX /utf-8 /EHsc /permissive- /Zc:__cplusplus /bigobj
    # Headers in <angle brackets> are other people's: Windows SDK (with C++/WinRT), WebView2, WIL.
    /external:anglebrackets /external:W0
    # "Unreachable code" comes from the optimizer, which /external does not reach: their templates would fail /WX.
    /wd4702)
  # Not for house.rc: the resource compiler knows none of these.
  target_compile_options(house_flags INTERFACE "$<$<COMPILE_LANGUAGE:CXX>:${cxx_flags}>")
else()
  target_compile_options(house_flags INTERFACE -Wall -Wextra -Werror)
endif()

# ---- Tests of the portable core. These build and run on every system. ----------------------------------------------

enable_testing()
find_package(Threads REQUIRED)
add_executable(win_core_test tests/win_core_test.cpp)
target_link_libraries(win_core_test PRIVATE house_flags Threads::Threads)
add_test(NAME win_core_test COMMAND win_core_test)

if(NOT WIN32)
  message(STATUS "Not Windows: only win_core_test is built")
  return()
endif()
if(NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "The house is built for 64-bit Windows: configure with -A x64")
endif()

# ---- Packages: pinned, and only headers and one static library. C++/WinRT comes with the Windows SDK. ---------------

set(HOUSE_PACKAGES_DIR "${CMAKE_CURRENT_SOURCE_DIR}/packages" CACHE PATH "Where the NuGet packages are kept between builds")
file(TO_CMAKE_PATH "${HOUSE_PACKAGES_DIR}" packages_dir)
find_program(NUGET_EXE nuget)

# Puts <id>.<version> into the packages folder unless it is there: with nuget.exe, else from nuget.org with a checksum.
function(house_package result id version sha256 probe)
  set(folder "${packages_dir}/${id}.${version}")
  if(NOT EXISTS "${folder}/${probe}" AND NUGET_EXE)
    message(STATUS "Restoring ${id} ${version} with nuget")
    execute_process(COMMAND "${NUGET_EXE}" install ${id} -Version ${version} -OutputDirectory "${packages_dir}"
      -Source https://api.nuget.org/v3/index.json -DependencyVersion Ignore -NonInteractive RESULT_VARIABLE failed OUTPUT_QUIET)
    if(failed)
      message(STATUS "nuget did not succeed (${failed}); downloading the package itself")
    endif()
  endif()
  if(NOT EXISTS "${folder}/${probe}")
    string(TOLOWER "${id}" lower)
    set(archive "${CMAKE_CURRENT_BINARY_DIR}/${lower}.${version}.zip")
    message(STATUS "Downloading ${id} ${version}")
    file(DOWNLOAD "https://api.nuget.org/v3-flatcontainer/${lower}/${version}/${lower}.${version}.nupkg" "${archive}"
      EXPECTED_HASH SHA256=${sha256} TLS_VERIFY ON)
    file(REMOVE_RECURSE "${folder}")
    file(ARCHIVE_EXTRACT INPUT "${archive}" DESTINATION "${folder}")
  endif()
  if(NOT EXISTS "${folder}/${probe}")
    message(FATAL_ERROR "${id} ${version} has no ${probe}")
  endif()
  set(${result} "${folder}" PARENT_SCOPE)
endfunction()

house_package(webview2 Microsoft.Web.WebView2 1.0.4443.33
  a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b build/native/x64/WebView2LoaderStatic.lib)
house_package(wil Microsoft.Windows.ImplementationLibrary 1.0.260126.7
  7d67bc71dd0edc342db44ea0334ac9b6a1776514f81694b0b5b3c7ac9d608e42 include/wil/com.h)

# ---- The app -------------------------------------------------------------------------------------------------------

if(NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/house.ico")
  message(FATAL_ERROR "house.ico is missing: run  node desktop/win/make-icon.mjs")
endif()

# An ASCII name here; build-win.ps1 names the finished program 我的小屋.exe.
add_executable(HouseDesktop WIN32
  src/main.cpp
  src/dcomp_shell.cpp
  src/arcade_server.cpp
  src/smtc_bridge.cpp
  src/wasapi_stage.cpp
  house.rc
  app.manifest)
set_source_files_properties(house.rc PROPERTIES OBJECT_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/house.ico")

target_compile_definitions(HouseDesktop PRIVATE
  UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN
  WINVER=0x0A00 _WIN32_WINNT=0x0A00 NTDDI_VERSION=0x0A00000C)
target_include_directories(HouseDesktop PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated")
target_include_directories(HouseDesktop SYSTEM PRIVATE "${webview2}/build/native/include" "${wil}/include")

# app.manifest says asInvoker itself: the linker's own copy of that would only be merged with it.
target_link_options(HouseDesktop PRIVATE /MANIFESTUAC:NO)
target_link_libraries(HouseDesktop PRIVATE house_flags
  "${webview2}/build/native/x64/WebView2LoaderStatic.lib"
  advapi32 avrt bcrypt comctl32 d2d1 d3d11 dcomp dwmapi gdi32 mmdevapi ole32 oleaut32 shell32 shlwapi user32 uuid uxtheme
  version windowsapp windowscodecs winhttp ws2_32)
