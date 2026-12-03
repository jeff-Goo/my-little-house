CC        = cc
LLVM_CC  ?= /opt/homebrew/opt/llvm/bin/clang
CFLAGS    = -std=c11 -Wall -Wextra -pthread -O2

SRCS_LIB = pool.c
SRCS_TST = test_pool.c
TARGET   = test_pool

SAN_CFLAGS  = -O1 -g
ASAN_BIN    = .test_pool_asan
TSAN_BIN    = .test_pool_tsan

.PHONY: all test asan tsan clean

all: $(TARGET)

$(TARGET): $(SRCS_LIB) $(SRCS_TST) pool.h
	$(CC) $(CFLAGS) $(SRCS_LIB) $(SRCS_TST) -o $(TARGET)

test: $(TARGET)
	./$(TARGET)

# Apple clang 自带的 ASan/TSan 运行时在当前 macOS 上无法初始化
# (进程在 main 之前卡死在 FindDynamicShadowStart), 因此 sanitizer
# 目标统一使用 Homebrew LLVM 的 clang.
check-llvm:
	@test -x $(LLVM_CC) || { \
		echo "error: $(LLVM_CC) not found."; \
		echo "       Install it with: brew install llvm"; \
		exit 1; }

asan: check-llvm
	$(LLVM_CC) $(CFLAGS) $(SAN_CFLAGS) -fsanitize=address,undefined \
		$(SRCS_LIB) $(SRCS_TST) -o $(ASAN_BIN)
	./$(ASAN_BIN)

tsan: check-llvm
	$(LLVM_CC) $(CFLAGS) $(SAN_CFLAGS) -fsanitize=thread \
		$(SRCS_LIB) $(SRCS_TST) -o $(TSAN_BIN)
	./$(TSAN_BIN)

clean:
	rm -f $(TARGET) *.o $(ASAN_BIN) $(TSAN_BIN)
