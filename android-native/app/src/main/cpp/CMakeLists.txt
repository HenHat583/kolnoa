cmake_minimum_required(VERSION 3.22.1)
project(kolnoa_engine)

# nodejs-mobile, prebuilt per ABI (path passed from app/build.gradle). Linking it here also packages it in the APK.
add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES IMPORTED_LOCATION ${LIBNODE}/bin/${ANDROID_ABI}/libnode.so)

add_library(engine SHARED engine.cpp)
target_include_directories(engine PRIVATE ${LIBNODE}/include/node)
target_link_libraries(engine node log)
