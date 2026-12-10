import { For, Show, createEffect, createSignal } from "solid-js";
import { feedback } from "../stores/feedbackStore";
import { Icon } from "./Icon";

const TOAST_ICON = {
  success: "check",
  error: "alert",
  warning: "alert",
  info: "info",
} as const;

export const FeedbackHost = () => {
  const [value, setValue] = createSignal("");

  createEffect(() => {
    setValue(feedback.dialog()?.initialValue || "");
  });

  const accept = () => {
    const current = feedback.dialog();
    if (!current) return;
    feedback.resolveDialog(current.kind === "prompt" ? value() : true);
  };

  return <>
    <div class="toast-viewport" aria-live="polite">
      <For each={feedback.toasts()}>{toast =>
        <div class={`app-toast ${toast.kind}`} role="status">
          <span class="app-toast-icon"><Icon name={TOAST_ICON[toast.kind]} size={13} /></span>
          <span class="app-toast-text">{toast.message}</span>
          <button
            type="button"
            class="app-toast-close"
            aria-label="关闭提示"
            title="关闭"
            onClick={() => feedback.dismissToast(toast.id)}
          >
            <Icon name="close" size={11} />
          </button>
        </div>
      }</For>
    </div>
    <Show when={feedback.dialog()}>{current =>
      <div class="modal-overlay feedback-overlay" role="presentation" onClick={() => feedback.resolveDialog(current().kind === "confirm" ? false : null)}>
        <section class="feedback-dialog" role="dialog" aria-modal="true" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); feedback.resolveDialog(current().kind === "confirm" ? false : null); } }}>
          <h3>{current().title}</h3>
          <p>{current().message}</p>
          <Show when={current().kind === "prompt"}>
            <input autofocus value={value()} onInput={event => setValue(event.currentTarget.value)} onKeyDown={event => {
              if (event.key === "Enter") accept();
              if (event.key === "Escape") feedback.resolveDialog(null);
            }} />
          </Show>
          <footer>
            <button class="btn-cancel" onClick={() => feedback.resolveDialog(current().kind === "confirm" ? false : null)}>取消</button>
            <button class="btn-save" onClick={accept}>确定</button>
          </footer>
        </section>
      </div>
    }</Show>
  </>;
};
