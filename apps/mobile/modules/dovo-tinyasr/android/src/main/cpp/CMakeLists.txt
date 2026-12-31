cmake_minimum_required(VERSION 3.18.1)
project(dovo_tinyasr_jni C)

add_library(dovo_tinyasr_mobile SHARED IMPORTED)
set_target_properties(
  dovo_tinyasr_mobile
  PROPERTIES IMPORTED_LOCATION
  "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libdovo_tinyasr_mobile.so"
)

add_library(dovo_tinyasr_jni SHARED dovo_tinyasr_jni.c)
target_include_directories(dovo_tinyasr_jni PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../../../../ios")
target_link_libraries(dovo_tinyasr_jni dovo_tinyasr_mobile)
