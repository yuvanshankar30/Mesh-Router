cmake_minimum_required(VERSION 3.22.1)

project(meshhighlights LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(MESH_HIGHLIGHTS_ROOT "${CMAKE_SOURCE_DIR}/..")

add_library(
  meshhighlights SHARED
  src/main/cpp/cpp-adapter.cpp
  "${MESH_HIGHLIGHTS_ROOT}/cpp/HybridMeshHighlights.cpp"
  "${MESH_HIGHLIGHTS_ROOT}/cpp/Utf16ToUtf8.cpp"
  "${MESH_HIGHLIGHTS_ROOT}/cpp/mesh_highlights.c"
  "${MESH_HIGHLIGHTS_ROOT}/Vendor/highlights/highlights.c"
  "${MESH_HIGHLIGHTS_ROOT}/Vendor/wasm2c/wasm-rt-impl.c"
  "${MESH_HIGHLIGHTS_ROOT}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/meshhighlights+autolinking.cmake)

target_include_directories(
  meshhighlights
  PRIVATE "${MESH_HIGHLIGHTS_ROOT}/cpp" "${MESH_HIGHLIGHTS_ROOT}/Vendor"
          "${MESH_HIGHLIGHTS_ROOT}/Vendor/highlights" "${MESH_HIGHLIGHTS_ROOT}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal
# handlers competing with ART's.
target_compile_definitions(
  meshhighlights PRIVATE WASM_RT_USE_MMAP=0 WASM_RT_MEMCHECK_BOUNDS_CHECK=1
                       WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# The lexers are generated code; keep them fast in debug builds too.
target_compile_options(meshhighlights PRIVATE -O2)

target_link_options(
  meshhighlights PRIVATE "-Wl,-z,common-page-size=16384" "-Wl,-z,max-page-size=16384"
)
