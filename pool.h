/*
 * pool.h - 线程安全的固定大小内存对象池
 *
 * 设计要点:
 *   - 对象池初始化时一次性申请 slab, 之后 alloc/free 不再调用 malloc.
 *   - 空闲对象使用侵入式(embedded)链表串联, 每个空闲槽位的前 sizeof(void*)
 *     字节保存下一个空闲槽位的地址.
 *   - 每个槽位有一个 "占用标记" (used[]), 释放时据此检测重复释放;
 *     同时校验指针是否落在本池 slab 内且对齐到槽位边界, 可拒绝外来指针.
 *   - 所有对共享状态的读写均由 pthread_mutex 保护.
 */
#ifndef POOL_H
#define POOL_H

#include <stddef.h>
#include <pthread.h>

/* pool_init / pool_free 的返回码 */
#define POOL_OK       0  /* 成功 */
#define POOL_EINVAL   1  /* 参数非法, 或指针不属于本对象池(越界/未对齐) */
#define POOL_EDOUBLE  2  /* 检测到重复释放 (double free) */

typedef struct pool {
    void           *slab;       /* 所有槽位的底层存储 */
    size_t          obj_size;   /* 调用者请求的对象大小 */
    size_t          slot_size;  /* 实际槽位步长(已按 max_align_t 对齐) */
    size_t          capacity;   /* 最大并发对象数 */
    size_t          in_use;     /* 当前已分配对象数 */
    void           *free_head;  /* 空闲链表头 */
    unsigned char  *used;       /* used[i] != 0 表示槽位 i 已分配 */
    pthread_mutex_t lock;       /* 保护以上所有字段 */
    int             initialized;
} pool_t;

/* 初始化对象池. 成功返回 POOL_OK, 失败返回 POOL_EINVAL.
 * 前置条件: pool 必须是未初始化(或已 pool_destroy)的结构体.
 * 对已初始化的池再次调用属未定义行为: 会对仍在使用的 mutex 重复
 * pthread_mutex_init, 并泄漏旧的 slab 与 used 数组. */
int pool_init(pool_t *pool, size_t obj_size, size_t capacity);

/* 申请一个对象. 池已耗尽时返回 NULL.
 * 返回对象的内容不确定: 首次分配时槽位被清零, 但从空闲链表回收的槽位开头
 * sizeof(void*) 字节保存着链表指针. 调用方需自行初始化所需字段. */
void *pool_alloc(pool_t *pool);

/* 归还一个对象. 成功返回 POOL_OK;
 * 指针不属于本池或未对齐返回 POOL_EINVAL;
 * 重复释放返回 POOL_EDOUBLE (此时池状态保持不变). */
int pool_free(pool_t *pool, void *obj);

/* 销毁对象池并释放底层内存. 调用时必须保证没有其它线程仍在使用该池:
 * pool_alloc / pool_free / pool_capacity / pool_in_use 均不得与
 * pool_destroy 并发, 否则构成数据竞争及 slab 的 use-after-free (UB).
 * 对已销毁/未初始化的池重复调用是安全的(空操作). */
void pool_destroy(pool_t *pool);

/* 以下两个查询接口不加锁, 只能在没有并发写的情况下调用(例如所有线程
 * join 之后), 主要用于测试与统计. */
size_t pool_capacity(const pool_t *pool);
size_t pool_in_use(const pool_t *pool);

#endif /* POOL_H */
