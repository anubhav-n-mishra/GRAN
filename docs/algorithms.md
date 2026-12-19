# Algorithms and data structures in GRAN

Use GRAN 0.4.1 or later. Check your installed compiler with `gran --version`. If `gran api shortest_path` prints nothing, rebuild from the checkout with `cargo install --path . --locked`. The executable embeds its standard library.

## Find two numbers that add up to a target

Run `gran run examples/twoSum.gran`. The program prints `0 1` because the values at those distinct indices are 2 and 7. For each new value, look up its complement among earlier values. Inserting after the lookup prevents a value from pairing with itself. Using `checked_sub` skips an impossible complement if subtraction would overflow.

The [implementation](../examples/twoSum.gran) takes expected O(n) time and O(n) extra space. Run `gran test examples/twoSum.gran` to exercise duplicate keys, empty input and integer limits.

## Choose a collection

All of these types are available without imports. For a collection of n items, costs below assume constant-time comparisons and hashing.

| Need | Type and operations | Cost |
| --- | --- | --- |
| Stack, random access | `List<T>` with `push`, `pop`, `get` | Amortized O(1) push, O(1) pop and lookup |
| FIFO or double-ended queue | `Deque<T>` with `push_back`, `pop_front` | Amortized O(1) at either end |
| Highest priority first | `Heap<T>` with `push`, `peek`, `pop` | O(1) peek, O(log n) pop |
| Membership or lookup | `Set<T>`, `Map<K, V>` | Expected O(1) lookup |
| Sorted keys and ranges | `OrderedSet<T>`, `OrderedMap<K, V>` | O(log n) lookup |
| Join two lists | `LinkedList<T>::append` | O(1) splice, O(n) traversal |

Use `get` to handle missing keys and indices. Indexing a missing element panics. Hash collections have unspecified iteration order. Use an ordered collection when the output must be reproducible.

```gran
use std::cmp::Reverse;

var pending = Heap::new();
pending.push(Reverse((5, "archive")));
pending.push(Reverse((1, "send")));
while let Some(Reverse((priority, task))) = pending.pop() {
    print(f"{priority} {task}");
}
```

A heap normally returns its largest element. `Reverse` makes the smallest tuple come first, so this prints `1 send` before `5 archive`. Equal priorities use the task name as a tie-breaker.

## Search and compare sequences

```gran
use algorithms::{binary_search, lower_bound, upper_bound};

let values = list[7, 2, 2, 9];
let sorted = lists::sorted(&values);
assert_eq!(binary_search(&sorted, &2), Some(0));
assert_eq!(binary_search(&sorted, &3), None);
let count = upper_bound(&sorted, &2) - lower_bound(&sorted, &2);
print(count);
```

| Function in `algorithms` | Contract | Time |
| --- | --- | --- |
| `lower_bound(xs, key)` | First index with value ≥ key, or length | O(log n) |
| `upper_bound(xs, key)` | First index with value > key, or length | O(log n) |
| `binary_search(xs, key)` | First match as `Option<usize>` | O(log n) |
| `lis_length(xs)` | Length of the longest strictly increasing subsequence, zero for empty input | O(n log n) |
| `find_all(xs, pattern)` | KMP search with overlaps, empty pattern matches every boundary | O(n + m) |
| `edit_distance(a, b)` | Unit-cost insertion, deletion and substitution by Unicode scalar value | O(nm + n + m) |

The first three functions require ascending input and skip validation. Sort once when serving many queries. `find_all` returns element indices, so `find_all("café".as_bytes(), "é".as_bytes())` uses byte offsets. For scalar indices, collect both strings with `.chars().collect::<List<_>>()`. Combining marks count separately. Edit distance keeps one row of O(min(n, m)) working memory.

## Traverse a graph and plan a route

In [routes.gran](../examples/routes.gran), vertex IDs index an array of names. Create a directed graph with `graphs::Graph::new(n)` and call `add_edge(from, to, weight)` for each connection. Add both directions for an undirected link. Weights are nonnegative `u64` values. Parallel edges, cycles, self-loops and zero weights are allowed.

```gran
use graphs::{Graph, GraphError};

fn main() -> Result<(), GraphError> {
    var tasks = Graph::new(4);
    tasks.add_edge(0, 1, 8)?;
    tasks.add_edge(0, 2, 2)?;
    tasks.add_edge(2, 1, 1)?;
    assert_eq!(tasks.bfs(0)?, list[0, 1, 2]);
    assert_eq!(tasks.shortest_path(0, 1)?, Some((3, list[0, 2, 1])));
    assert_eq!(tasks.shortest_path(0, 3)?, None);
    print("{:?}", tasks.topological_sort()?);
    Ok(())
}
```

- `bfs(start)` visits reachable vertices in increasing hop count. `dfs(start)` follows the first unvisited outgoing edge before backtracking. Both use insertion order and ignore weights.
- `topological_sort()` orders all vertices, including isolated ones. A directed cycle produces `Err(GraphError::Cycle)`.
- `shortest_path(start, end)` uses Dijkstra's algorithm. A reachable endpoint gives `Ok(Some((cost, path)))` including both endpoints. Costs accumulate in `u128`. An unreachable endpoint gives `Ok(None)`. An index outside `0..n` gives `Err(GraphError::InvalidVertex(index))`.
- Traversals and topological sorting take O(V + E) time. Dijkstra uses a heap with stale entries and takes O(V + E log(E + 1)) time. For negative costs, choose a different algorithm.

## Track connected components

Use `structures::DisjointSet` when adding undirected links and asking whether two nodes belong to the same group. The structure uses union by size and path halving. A sequence of operations costs amortized O(α(n)) per operation, where α is the inverse Ackermann function.

```gran
var network = structures::DisjointSet::new(4);
assert_eq!(network.union(0, 1), Some(true));
assert_eq!(network.union(1, 0), Some(false));
assert_eq!(network.component_size(0), Some(2));
assert_eq!(network.find(4), None);
print(network.components());
```

The result is three components. `union` returns `Some(false)` when the nodes already share a root. Invalid indices return `None`. A later union can change the representative returned by `find`. Rebuild the structure after deleting edges.

## Query and update ranges

Use `structures::SegmentTree` for repeated queries with point updates. Supply a two-sided identity and an associative operation. The tree preserves left-to-right order. Addition with zero and concatenation with empty text are examples.

```gran
let sales: List<Int> = list[4, 2, 7, 1];
var totals = structures::SegmentTree::new(&sales, 0, |a, b| a + b);
assert_eq!(totals.query(1, 3), Some(9));
assert!(totals.update(2, 10));
assert_eq!(totals.query(1, 3), Some(12));
assert_eq!(totals.query(2, 2), Some(0));
assert_eq!(totals.query(0, 5), None);
print(totals.query(0, 4).unwrap());
```

The end index is exclusive. Reversed or out-of-bounds queries return `None`. Invalid updates return `false`. Construction takes O(n) space and work. Updates and queries take O(log n) combines. Cloning or joining long strings can dominate those costs.

## Reproduce the checks

Run `gran test tests/algorithms.gran --release` and repeat with `--wasm` after installing Node and the Rust WASI target. The [tests](../tests/algorithms.gran) compare Dijkstra against Floyd–Warshall on 32 graphs, enumerate 3,280 short sequences for search and subsequence checks, and verify every valid interval across tree sizes 0 through 17 after edits. See [the implementation](../granlang/algorithms.gran), [graph methods](../granlang/graphs.gran) and [data structures](../granlang/structures.gran).
