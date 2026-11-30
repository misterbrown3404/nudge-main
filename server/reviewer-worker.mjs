export function startReviewerResponseWorker({
  run,
  intervalMs = 5 * 60 * 1000,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
  onError = () => {},
}) {
  let running = false;
  let stopped = false;
  const invoke = async () => {
    if (running || stopped) return;
    running = true;
    try { await run(); }
    catch (error) { onError(error); }
    finally { running = false; }
  };
  const timer = setIntervalImpl(() => { void invoke(); }, intervalMs);
  timer?.unref?.();
  void invoke();
  return () => {
    stopped = true;
    clearIntervalImpl(timer);
  };
}
