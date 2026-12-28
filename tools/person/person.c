/*
 * person: finds the person in every picture of a video, with Robust Video Matting.
 *
 *   person <width> <height> <look> <threads> [live]
 *
 * It reads pictures (red, green and blue, a byte each, <width> x <height>, one after the other) and writes for every one of them how much of each point is the person
 * (a byte for every point, 255 is all of it). It ends when there are no more. <look>: how wide the copy is on which the person is found; the edges are then made as fine as the
 * picture itself. With "live" there is one more byte before every picture: 1 when it has nothing to do with the one before.
 *
 * The network is in the file rvm_mobilenetv3_fp32.onnx next to this program, and what runs it in onnxruntime.dll (libonnxruntime.so) there. Nothing is asked of the internet.
 *
 * Copyright (C) 2026 the makers of Screen Snap. This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as
 * published by the Free Software Foundation, version 3. It comes without any warranty; see LICENSE.txt. Robust Video Matting is by Shanchuan Lin, Linjie Yang, Imran Saleemi and
 * Soumyadip Sengupta (GPL 3, https://github.com/PeterL1n/RobustVideoMatting).
 */
#ifndef _WIN32
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "onnxruntime_c_api.h"

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#define ENGINE L"onnxruntime.dll"
#define NETWORK L"rvm_mobilenetv3_fp32.onnx"
typedef wchar_t letter;
#else
#include <dlfcn.h>
#include <unistd.h>
#define ENGINE "libonnxruntime.so"
#define NETWORK "rvm_mobilenetv3_fp32.onnx"
typedef char letter;
#endif

/* A first picture is looked at this many times: the network gets surer when it has seen somebody before. */
#define FIRST 3
#define FOLDER 32768

static int fail(int code, const char *what) {
  fprintf(stderr, "person: %s\n", what);
  return code;
}

/* A file next to this program. */
static int beside(const letter *name, letter *out) {
#ifdef _WIN32
  DWORD n = GetModuleFileNameW(NULL, out, FOLDER);
  if (!n || n >= FOLDER) return 0;
  while (n && out[n - 1] != L'\\') n--;
  if (n + wcslen(name) + 1 > FOLDER) return 0;
  wcscpy(out + n, name);
#else
  ssize_t n = readlink("/proc/self/exe", out, FOLDER - 1);
  if (n <= 0) return 0;
  while (n && out[n - 1] != '/') n--;
  if ((size_t)n + strlen(name) + 1 > FOLDER) return 0;
  strcpy(out + n, name);
#endif
  return 1;
}

static const OrtApiBase *engine(const letter *file) {
  typedef const OrtApiBase *(ORT_API_CALL * Base)(void);
#ifdef _WIN32
  /* (with what it needs itself taken from this folder first) */
  HMODULE lib = LoadLibraryExW(file, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
  Base get = lib ? (Base)(void *)GetProcAddress(lib, "OrtGetApiBase") : NULL;
#else
  void *lib = dlopen(file, RTLD_NOW | RTLD_LOCAL);
  Base get = lib ? (Base)dlsym(lib, "OrtGetApiBase") : NULL;
#endif
  return get ? get() : NULL;
}

/* Exactly this much, or what is left. */
static size_t take(void *to, size_t n) {
  size_t got = 0;
  while (got < n) {
    size_t k = fread((char *)to + got, 1, n - got, stdin);
    if (!k) break;
    got += k;
  }
  return got;
}

static const OrtApi *ort;
static int wrong(OrtStatus *s) {
  if (!s) return 0;
  fprintf(stderr, "person: %s\n", ort->GetErrorMessage(s));
  ort->ReleaseStatus(s);
  return 1;
}

int main(int argc, char **argv) {
  static letter path[FOLDER];
  static unsigned char out[1 << 16];
  const char *in_names[] = {"src", "r1i", "r2i", "r3i", "r4i", "downsample_ratio"}, *out_names[] = {"pha", "r1o", "r2o", "r3o", "r4o"};
  int w = argc > 4 ? atoi(argv[1]) : 0, h = argc > 4 ? atoi(argv[2]) : 0, look = argc > 4 ? atoi(argv[3]) : 0, threads = argc > 4 ? atoi(argv[4]) : 0;
  int live = argc > 5 && !strcmp(argv[5], "live");
  if (w < 32 || h < 32 || w > 4096 || h > 4096 || look < 64 || threads < 1 || threads > 64) return fail(2, "person <width> <height> <look> <threads> [live]");
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  if (!beside(ENGINE, path)) return fail(3, "where am I?");
  const OrtApiBase *base = engine(path);
  if (!base || !(ort = base->GetApi(ORT_API_VERSION))) return fail(3, "the engine can't be started");

  OrtEnv *env = NULL;
  OrtSessionOptions *how = NULL;
  OrtSession *net = NULL;
  OrtMemoryInfo *mem = NULL;
  if (wrong(ort->CreateEnv(ORT_LOGGING_LEVEL_FATAL, "person", &env))) return 3;
  /* (the engine as Microsoft builds it tells Windows how it is used; not this one) */
  if (wrong(ort->DisableTelemetryEvents(env))) return 3;
  if (wrong(ort->CreateSessionOptions(&how)) || wrong(ort->SetIntraOpNumThreads(how, threads)) || wrong(ort->SetInterOpNumThreads(how, 1)) || wrong(ort->SetSessionLogSeverityLevel(how, 4))) return 3;
  /* (live there is time between two pictures: then the computer is for something else) */
  if (live && wrong(ort->AddSessionConfigEntry(how, "session.intra_op.allow_spinning", "0"))) return 3;
  if (!beside(NETWORK, path)) return fail(3, "where am I?");
  if (wrong(ort->CreateSession(env, path, how, &net))) return 3;
  if (wrong(ort->CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &mem))) return 3;

  size_t n = (size_t)w * h;
  unsigned char *rgb = malloc(n * 3), *mask = malloc(n);
  float *src = malloc(n * 3 * sizeof(float)), none = 0, ratio = look < w ? (float)look / w : 1, light[256];
  if (!rgb || !mask || !src) return fail(3, "there is too little memory");
  for (int i = 0; i < 256; i++) light[i] = i / 255.0f;
  const int64_t shape[] = {1, 3, h, w}, single[] = {1, 1, 1, 1}, one[] = {1};
  OrtValue *in[6] = {0}, *empty = NULL;
  if (wrong(ort->CreateTensorWithDataAsOrtValue(mem, src, n * 3 * sizeof(float), shape, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in[0])) ||
      wrong(ort->CreateTensorWithDataAsOrtValue(mem, &none, sizeof none, single, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &empty)) ||
      wrong(ort->CreateTensorWithDataAsOrtValue(mem, &ratio, sizeof ratio, one, 1, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in[5]))) return 3;
  for (int i = 1; i < 5; i++) in[i] = empty;
  setvbuf(stdout, (char *)out, _IOFBF, sizeof out);

  for (int first = 1;; first = 0) {
    if (live) {
      int c = getchar();
      if (c == EOF) return 0;
      first |= c == 1;
    }
    size_t got = take(rgb, n * 3);
    if (!got && !live) return 0;
    if (got < n * 3) return fail(4, "the last picture is not whole");
    for (int c = 0; c < 3; c++) {
      float *to = src + n * c;
      const unsigned char *from = rgb + c;
      for (size_t i = 0; i < n; i++) to[i] = light[from[i * 3]];
    }
    OrtValue *said[5] = {0};
    for (int k = first ? FIRST : 1; k > 0; k--) {
      if (first && k == FIRST) for (int i = 1; i < 5; i++) {
        if (in[i] != empty) ort->ReleaseValue(in[i]);
        in[i] = empty;
      }
      if (said[0]) ort->ReleaseValue(said[0]);
      memset(said, 0, sizeof said);
      if (wrong(ort->Run(net, NULL, in_names, (const OrtValue *const *)in, 6, out_names, 5, said))) return 5;
      for (int i = 1; i < 5; i++) {
        if (in[i] != empty) ort->ReleaseValue(in[i]);
        in[i] = said[i];
      }
    }
    float *a = NULL;
    if (wrong(ort->GetTensorMutableData(said[0], (void **)&a))) return 5;
    /* what is almost nobody is nobody, and almost somebody somebody: no veil of the room, and no holes */
    for (size_t i = 0; i < n; i++) {
      float v = (a[i] - 0.12f) / 0.76f;
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      mask[i] = (unsigned char)(v * v * (3 - 2 * v) * 255 + 0.5f);
    }
    ort->ReleaseValue(said[0]);
    if (fwrite(mask, 1, n, stdout) != n || fflush(stdout)) return 0; /* (nobody listens any more) */
  }
}
