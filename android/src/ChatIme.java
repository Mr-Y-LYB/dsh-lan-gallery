package cn.dsh.gallery;

/** Narrow fallback for a second tap on an already focused, idle chat editor. */
final class ChatIme {
  enum Action { NONE, SHOW, RECONNECT }

  static Action action(String imePackage, boolean visible, int overlap, boolean hardwareKeyboard,
      boolean touchExploration) {
    // A floating keyboard can also have zero insets. Don't reset other IMEs.
    if (!"com.tencent.wetype".equals(imePackage) || hardwareKeyboard || touchExploration
        || overlap != 0) return Action.NONE;
    return visible ? Action.RECONNECT : Action.SHOW;
  }
}
