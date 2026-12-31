package cn.dsh.gallery;

/** Gesture-driven fallback for a stalled WeType input connection. */
final class ChatIme {
  enum Action { NONE, SHOW, RECONNECT }

  static Action action(String imePackage, boolean visible, int overlap, boolean hardwareKeyboard,
      boolean touchExploration, boolean active, boolean accepting, boolean repeat) {
    if (!"com.tencent.wetype".equals(imePackage) || hardwareKeyboard || touchExploration)
      return Action.NONE;
    // Returning to an editor can leave a stale or inactive input connection,
    // even when Android still reports a visible (possibly docked) keyboard.
    if (!active || !accepting) return Action.RECONNECT;
    if (visible && overlap > 0) return Action.NONE;
    // Let normal first-tap/floating-IME handling stand; reconnect only when
    // the user deliberately taps the same idle editor again.
    if (repeat) return Action.RECONNECT;
    return visible ? Action.NONE : Action.SHOW;
  }
}
