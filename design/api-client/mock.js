/* 设计稿交互：屏幕切换 / 明暗切换 / 自适应缩放。纯评审用，不属于产品代码。 */
(() => {
  const stage = document.querySelector(".stage");
  const wrap = document.querySelector(".wrap");

  const fit = () => {
    if (!stage || !wrap) return;
    const available = Math.max(760, window.innerWidth - 44);
    const scale = Math.min(1, available / 1440);
    stage.style.transform = `scale(${scale})`;
    wrap.style.height = `${Math.round(860 * scale + 96)}px`;
  };
  window.addEventListener("resize", fit);
  fit();

  const buttons = [...document.querySelectorAll(".seg button[data-screen]")];
  const screens = [...document.querySelectorAll(".screen")];

  const activate = (name) => {
    screens.forEach(el => { el.hidden = el.dataset.screen !== name; });
    buttons.forEach(el => el.classList.toggle("on", el.dataset.screen === name));
  };
  buttons.forEach(btn => btn.addEventListener("click", () => activate(btn.dataset.screen)));
  const requested = new URLSearchParams(location.search).get("screen");
  const initial = screens.find(el => el.dataset.screen === requested)?.dataset.screen;
  if (screens.length) activate(initial || screens[0].dataset.screen);

  const themeParam = new URLSearchParams(location.search).get("theme");
  if (themeParam === "dark") {
    document.documentElement.dataset.theme = "dark";
    document.querySelectorAll("[data-toggle-theme]").forEach(b => { b.textContent = "☾ 深色"; });
  }

  document.querySelectorAll("[data-toggle-theme]").forEach(btn => {
    btn.addEventListener("click", () => {
      const root = document.documentElement;
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      btn.textContent = next === "dark" ? "☾ 深色" : "☀ 浅色";
      fit();
    });
  });

  window.addEventListener("keydown", event => {
    if (event.target instanceof HTMLInputElement) return;
    const index = Number(event.key);
    if (index >= 1 && index <= buttons.length) buttons[index - 1].click();
  });
})();
