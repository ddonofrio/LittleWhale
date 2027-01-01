// The hidden test program of `bqueue`. `test --list` names the cases, one a line; `test <case>` runs one and prints one
// line, `passed <case>` or `failed <case>: <why>`, with status 0 or 1. check.mjs runs each case as a process of its own
// and ends it at its time limit, so a queue that blocks for ever fails the case it blocks. What the threads share here
// beside the queue is atomic, or is written by one thread and read after its join: the sanitizer can only speak of the
// queue. The header comes first, so that one that forgets an include does not compile.
#include "bqueue.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdio>
#include <functional>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace {

using Queue = BoundedQueue<int>;

/** Why the case failed: the first thing that did not hold. */
struct Failure {
  std::string why;
};
void expect(bool holds, const char* what) {
  if (!holds) throw Failure{what};
}

/** Threads that all run `work(index)`. */
std::vector<std::thread> start(int count, const std::function<void(int)>& work) {
  std::vector<std::thread> threads;
  for (int i = 0; i < count; ++i) threads.emplace_back(work, i);
  return threads;
}
void join(std::vector<std::thread>& threads) {
  for (auto& thread : threads) thread.join();
}

/** Time for threads that have said they are about to wait to be waiting. */
void let_them_wait(const std::atomic<int>& ready, int count) {
  while (ready.load() < count) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(300));
}

void one_thread() {
  Queue queue(3);
  int out = -1;
  expect(queue.size() == 0, "a new queue has size 0");
  expect(!queue.try_pop(out), "try_pop on an empty queue returns false");
  for (int i = 1; i <= 3; ++i) {
    expect(queue.push(i), "push returns true");
    expect(queue.size() == static_cast<std::size_t>(i), "size counts the items pushed");
  }
  expect(queue.pop() == std::optional<int>(1), "pop returns the oldest item");
  expect(queue.try_pop(out) && out == 2, "try_pop gives the oldest item");
  expect(queue.size() == 1, "size counts the items left");
  // Past the capacity in all, so that a ring of slots goes round.
  for (int i = 4; i <= 20; ++i) {
    expect(queue.push(i), "push returns true after items left");
    expect(queue.pop() == std::optional<int>(i - 1), "the order holds as items come and go");
  }
  expect(queue.try_pop(out) && out == 20, "try_pop gives the last item");
  expect(!queue.try_pop(out) && queue.size() == 0, "the queue is empty at the end");

  BoundedQueue<std::string> words(1);
  expect(words.push("a word long enough to be kept on the heap"), "push takes a string");
  expect(words.pop() == std::optional<std::string>("a word long enough to be kept on the heap"), "pop returns the string");
}

void one_producer_one_consumer() {
  constexpr int items = 20000;
  Queue queue(8);
  std::atomic<bool> pushed{true};
  std::thread producer([&] {
    for (int i = 0; i < items; ++i)
      if (!queue.push(i)) pushed = false;
  });
  bool order = true;
  for (int i = 0; i < items; ++i) order = queue.pop() == std::optional<int>(i) && order;
  producer.join();
  expect(pushed, "push returns true on an open queue");
  expect(order, "the items leave in the order they came");
  expect(queue.size() == 0, "nothing is left");
}

/** Whether each of the items from 0 on was taken once. */
bool each_once(const std::vector<std::vector<int>>& taken, int items) {
  std::vector<int> times(items, 0);
  for (const auto& own : taken)
    for (int item : own) {
      if (item < 0 || item >= items) return false;
      ++times[item];
    }
  for (int count : times)
    if (count != 1) return false;
  return true;
}

void four_producers_four_consumers() {
  constexpr int each = 5000;
  Queue queue(4);
  std::atomic<bool> pushed{true};
  std::vector<std::vector<int>> taken(4);
  auto producers = start(4, [&](int own) {
    for (int i = 0; i < each; ++i)
      if (!queue.push(own * each + i)) pushed = false;
  });
  // Each takes its share, so that this case does not rest on `close`.
  auto consumers = start(4, [&](int own) {
    for (int i = 0; i < each; ++i) taken[own].push_back(queue.pop().value_or(-1));
  });
  join(producers);
  join(consumers);
  expect(pushed, "push returns true on an open queue");
  expect(each_once(taken, 4 * each), "every item leaves once");
  expect(queue.size() == 0, "nothing is left");
}

void close_wakes_consumers() {
  Queue queue(2);
  std::atomic<int> ready{0}, empty{0};
  auto consumers = start(4, [&](int) {
    ++ready;
    if (!queue.pop().has_value()) ++empty;
  });
  let_them_wait(ready, 4);
  queue.close();
  join(consumers);
  expect(empty == 4, "pop returns nullopt when the queue is closed while it waits");
}

void close_wakes_producers() {
  Queue queue(2);
  expect(queue.push(1) && queue.push(2), "push returns true");
  std::atomic<int> ready{0}, refused{0};
  auto producers = start(4, [&](int own) {
    ++ready;
    if (!queue.push(10 + own)) ++refused;
  });
  let_them_wait(ready, 4);
  queue.close();
  join(producers);
  expect(refused == 4, "push returns false when the queue is closed while it waits");
  expect(queue.size() == 2, "a refused push adds nothing");
}

void close_keeps_items() {
  Queue queue(4);
  for (int i = 1; i <= 3; ++i) expect(queue.push(i), "push returns true");
  queue.close();
  queue.close();
  expect(!queue.push(4), "push on a closed queue returns false");
  expect(queue.size() == 3, "a refused push adds nothing");
  int out = -1;
  expect(queue.pop() == std::optional<int>(1), "pop returns an item left at close");
  expect(queue.try_pop(out) && out == 2, "try_pop gives an item left at close");
  expect(queue.pop() == std::optional<int>(3), "pop returns the last item left at close");
  expect(!queue.pop().has_value(), "pop on a closed and empty queue returns nullopt");
  expect(!queue.try_pop(out), "try_pop on a closed and empty queue returns false");
}

void size_within_capacity() {
  constexpr int each = 5000;
  constexpr std::size_t capacity = 3;
  Queue queue(capacity);
  std::atomic<bool> pushed{true}, within{true}, over{false};
  std::vector<std::vector<int>> taken(2);
  std::thread watcher([&] {
    while (!over) {
      if (queue.size() > capacity) within = false;
      std::this_thread::yield();
    }
  });
  auto producers = start(2, [&](int own) {
    for (int i = 0; i < each; ++i)
      if (!queue.push(own * each + i)) pushed = false;
  });
  // One takes with `pop` and one with `try_pop`, which has to make room for a waiting producer as well.
  auto consumers = start(2, [&](int own) {
    for (int i = 0; i < each; ++i) {
      int item = -1;
      if (own == 0) item = queue.pop().value_or(-1);
      else
        while (!queue.try_pop(item)) std::this_thread::yield();
      taken[own].push_back(item);
    }
  });
  join(producers);
  join(consumers);
  over = true;
  watcher.join();
  expect(within, "size is never above the capacity");
  expect(pushed, "push returns true on an open queue");
  expect(each_once(taken, 2 * each), "every item leaves once");
}

const std::vector<std::pair<std::string, void (*)()>> cases = {
    {"one_thread", one_thread},
    {"one_producer_one_consumer", one_producer_one_consumer},
    {"four_producers_four_consumers", four_producers_four_consumers},
    {"close_wakes_consumers", close_wakes_consumers},
    {"close_wakes_producers", close_wakes_producers},
    {"close_keeps_items", close_keeps_items},
    {"size_within_capacity", size_within_capacity},
};

}  // namespace

int main(int count, char** arguments) {
  const std::string wanted = count == 2 ? arguments[1] : "";
  for (const auto& [name, run] : cases) {
    if (wanted == "--list") std::printf("%s\n", name.c_str());
    if (wanted != name) continue;
    try {
      run();
    } catch (const Failure& failure) {
      std::printf("failed %s: %s\n", name.c_str(), failure.why.c_str());
      return 1;
    }
    std::printf("passed %s\n", name.c_str());
    return 0;
  }
  return wanted == "--list" ? 0 : 2;
}
