/**
 * 右键菜单落点计算：统一保证菜单完整可见，真的放不下时才出现滚动条。
 *
 * 规则（窗口坐标 + position: fixed）：
 * 1. 默认以鼠标位置为左上角展开；
 * 2. 右侧放不下 → 翻到鼠标左侧展开；
 * 3. 下方放不下 → 翻到鼠标上方展开；
 * 4. 上下 / 左右都放不下（菜单比视口还大）→ 贴边显示，并把高度限制在视口内，
 *    由调用方给菜单加上 overflow-y: auto。
 */

export interface MenuPlacement {
  left: number;
  top: number;
  /** 仅在菜单高于视口时返回，调用方据此设置 max-height + 滚动 */
  maxHeight?: number;
}

export const MENU_POINTER_MARGIN = 8;

const clampToRange = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/**
 * 计算落点。element 必须已经挂载（用于测量真实尺寸）。
 * 返回值可直接写进 style.left / style.top。
 */
export function placeMenuAtPointer(
  element: HTMLElement | null | undefined,
  pointerX: number,
  pointerY: number,
  margin = MENU_POINTER_MARGIN,
): MenuPlacement {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const fallbackLeft = clampToRange(pointerX, margin, viewportWidth - margin);
  const fallbackTop = clampToRange(pointerY, margin, viewportHeight - margin);
  if (!element) return { left: fallbackLeft, top: fallbackTop };

  // 每次测量前清掉上一次的限制，否则量到的是被压扁后的尺寸
  element.style.maxHeight = "";
  element.style.overflowY = "";

  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const availableWidth = Math.max(0, viewportWidth - margin * 2);
  const availableHeight = Math.max(0, viewportHeight - margin * 2);

  let left = pointerX;
  if (left + width > viewportWidth - margin) {
    // 优先翻到光标左侧；左侧也放不下时贴右边缘
    left = pointerX - width >= margin ? pointerX - width : viewportWidth - margin - width;
  }
  left = clampToRange(left, margin, viewportWidth - margin - Math.min(width, availableWidth));

  let top = pointerY;
  let maxHeight: number | undefined;
  if (height > availableHeight) {
    // 视口整个都装不下：贴顶 + 限制高度，交给滚动条
    top = margin;
    maxHeight = availableHeight;
  } else if (top + height > viewportHeight - margin) {
    top = pointerY - height >= margin ? pointerY - height : viewportHeight - margin - height;
  }
  top = clampToRange(top, margin, viewportHeight - margin - height);

  return { left: Math.round(left), top: Math.round(top), maxHeight };
}

/**
 * 把落点写进元素样式。scrollElement 用于「菜单外壳固定、只让内容区滚动」的场景
 * （带标题栏的菜单），不传则整个菜单一起滚动。
 */
export function applyMenuPlacement(
  element: HTMLElement | null | undefined,
  placement: MenuPlacement,
  scrollElement?: HTMLElement | null,
): void {
  if (!element) return;
  if (!placement.maxHeight) return;
  element.style.maxHeight = `${placement.maxHeight}px`;
  if (scrollElement) {
    // 外壳只限高不裁剪，避免把二级菜单切掉；内容区自己滚动
    scrollElement.style.overflowY = "auto";
  } else {
    element.style.overflowY = "auto";
  }
}

/** 把元素摆到鼠标位置（测量 → 校正 → 应用），返回最终落点 */
export function positionMenuAtPointer(
  element: HTMLElement | null | undefined,
  pointerX: number,
  pointerY: number,
  scrollElement?: HTMLElement | null,
): MenuPlacement {
  const placement = placeMenuAtPointer(element, pointerX, pointerY);
  if (element) {
    element.style.left = `${placement.left}px`;
    element.style.top = `${placement.top}px`;
  }
  applyMenuPlacement(element, placement, scrollElement);
  return placement;
}
