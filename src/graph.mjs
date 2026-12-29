// Lane layout for the commit graph. Input: commits newest-first in topo order.
// Each edge travels down a reserved lane so lines never cross unrelated nodes.

export function layoutGraph(commits) {
  const lanes = [];
  const pos = new Map();
  const pending = [];
  let width = 0;
  const freeLane = () => {
    let i = lanes.indexOf(null);
    if (i < 0) { i = lanes.length; lanes.push(null); }
    return i;
  };

  commits.forEach((c, row) => {
    let col = lanes.indexOf(c.sha);
    if (col < 0) col = freeLane();
    for (let k = 0; k < lanes.length; k++) if (lanes[k] === c.sha) lanes[k] = null;
    pos.set(c.sha, { row, col });
    c.parents.forEach((p, j) => {
      let lane = lanes.indexOf(p);
      if (lane < 0) {
        lane = j === 0 && lanes[col] === null ? col : freeLane();
        lanes[lane] = p;
      }
      pending.push({ from: c.sha, to: p, fromRow: row, fromCol: col, lane, merge: j > 0 });
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    width = Math.max(width, col + 1, lanes.length);
  });

  const n = commits.length;
  const edges = pending.map((e) => {
    const target = pos.get(e.to);
    return { ...e, toRow: target ? target.row : n, toCol: target ? target.col : e.lane, offscreen: !target };
  });
  for (const c of commits) c.graph = pos.get(c.sha);
  return { width, rows: n, edges };
}
