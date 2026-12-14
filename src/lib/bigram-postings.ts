// 哈希只负责定位，碰撞时核对完整字对。用一段连续文档号存下全部倒排表，
// 先按文档扫描，记下字对编号和次数，再按次数分配区间，顺序填入各自的文档号。
export class BigramPostings {
  private table: Uint32Array;
  private keys: Int32Array;
  private last: Uint32Array;
  private ends: Uint32Array;
  private groups: Uint32Array;
  private ids: Uint32Array;
  private used = 0;
  private entries = 0;
  get size() { return this.entries; }
  constructor(expected: number) {
    const n = 2 ** Math.ceil(Math.log2(Math.max(128, expected)));
    this.table = new Uint32Array(n);
    this.keys = new Int32Array(n);
    this.last = new Uint32Array(n);
    this.ends = new Uint32Array(n);
    this.groups = new Uint32Array(n * 5);
    this.ids = new Uint32Array(n * 5);
  }
  private slot(key: number) {
    const mask = this.table.length - 1;
    const hash = Math.imul(key ^ (key >>> 16), 0x9e3779b1);
    let i = (hash ^ (hash >>> 16)) & mask;
    while (this.table[i] && this.keys[this.table[i]] !== key) i = (i + 1) & mask;
    return i;
  }
  private expand() {
    const { keys, last, ends } = this;
    this.table = new Uint32Array(keys.length * 2);
    this.keys = new Int32Array(this.table.length);
    this.keys.set(keys);
    this.last = new Uint32Array(this.table.length);
    this.last.set(last);
    this.ends = new Uint32Array(this.table.length);
    this.ends.set(ends);
    for (let i = 1; i <= this.size; i++) this.table[this.slot(keys[i])] = i;
  }
  add(key: number, doc: number) {
    if (!this.groups.length) throw new Error("index is sealed");
    if (this.size * 3 >= this.table.length * 2) this.expand();
    const slot = this.slot(key);
    let group = this.table[slot];
    if (!group) {
      group = ++this.entries;
      this.table[slot] = group;
      this.keys[group] = key;
    } else if (this.last[group] === doc) return 0;
    else if (this.last[group] > doc) throw new Error("index document order");
    this.last[group] = doc;
    this.ends[group]++;
    if (this.used === this.ids.length) {
      const { ids, groups } = this;
      this.ids = new Uint32Array(ids.length * 2);
      this.ids.set(ids);
      this.groups = new Uint32Array(groups.length * 2);
      this.groups.set(groups);
    }
    this.ids[this.used] = doc;
    this.groups[this.used++] = group;
    return 1;
  }
  seal() {
    if (!this.groups.length) return;
    let start = 0;
    for (let i = 1; i <= this.size; i++) {
      const n = this.ends[i];
      this.ends[i] = start;
      start += n;
    }
    const ordered = new Uint32Array(this.used);
    for (let i = 0; i < this.used; i++) ordered[this.ends[this.groups[i]]++] = this.ids[i];
    this.ids = ordered;
    this.last = new Uint32Array();
    this.groups = new Uint32Array();
  }
  get(key: number) {
    if (this.groups.length) throw new Error("index not sealed");
    const group = this.table[this.slot(key)];
    return group ? this.ids.subarray(this.ends[group - 1], this.ends[group]) : undefined;
  }
}
