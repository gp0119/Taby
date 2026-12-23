export function isUndef(value: unknown) {
  return value === undefined
}

export function isNull(value: unknown) {
  return value === null
}

// 输入法组字时的按键用于上屏或选字；Safari 上屏回车的 isComposing 为 false，需靠 keyCode 229 识别
export function isImeKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229
}
