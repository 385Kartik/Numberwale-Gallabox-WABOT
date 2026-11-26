// Blocks MongoDB operator injection: a client must never be able to send keys such
// as {"$ne": null} that turn a plain value into a database query.

/** Removes "$..." and "__proto__" keys from client input, in place and at any depth. */
export function stripOperatorKeys(input) {
  const removed = [];
  const stack = [input];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    for (const key of Object.keys(node)) {
      if (key.startsWith('$') || key === '__proto__') {
        delete node[key];
        removed.push(key);
      } else {
        stack.push(node[key]);
      }
    }
  }
  return removed;
}

export function sanitizeInput(req, res, next) {
  const removed = [...stripOperatorKeys(req.body), ...stripOperatorKeys(req.query)];
  if (removed.length) {
    console.warn(`[Security] Removed operator keys from ${req.method} ${req.path}: ${removed.slice(0, 5).join(', ')}`);
  }
  next();
}
