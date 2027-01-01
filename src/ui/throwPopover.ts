import { cleanOverride, patternSlots } from "../core/throwOverrides";
import type { ParsedSiteswap, ThrowOverride, ThrowPath, ThrowStyle } from "../core/types";

export type ThrowPopoverTarget = {
  pattern: ParsedSiteswap;
  slot: number;
  propType: "ball" | "club" | "ring";
  /** Anchor coordinates on screen (from a 3D prop click or a sidebar tile click). */
  anchorX: number;
  anchorY: number;
  /** Called when the popover closes or switches to another target. */
  onClose?: () => void;
  onChange: (nextOverrides: Record<number, ThrowOverride>) => void;
};

const STYLE_OPTIONS: readonly { value: "" | Exclude<ThrowStyle, "millsMess">; label: string }[] = [
  { value: "", label: "Auto (pattern)" },
  { value: "standard", label: "Standard" },
  { value: "backcross", label: "Backcross" },
  { value: "overhead", label: "Overhead" },
  { value: "albert", label: "Albert (body)" },
  { value: "trebla", label: "Trebla (reverse body)" },
];

const SPIN_OPTIONS: readonly { value: number | undefined; label: string; title: string }[] = [
  { value: undefined, label: "Auto", title: "Auto spins" },
  { value: 0, label: "0", title: "Flat (0 spins)" },
  { value: 1, label: "1", title: "Single (1 spin)" },
  { value: 2, label: "2", title: "Double (2 spins)" },
  { value: 3, label: "3", title: "Triple (3 spins)" },
  { value: 4, label: "4", title: "Quad (4 spins)" },
  { value: 5, label: "5", title: "Quintuple (5 spins)" },
];

const PATH_OPTIONS: readonly { value: ThrowPath | undefined; label: string; title: string }[] = [
  { value: undefined, label: "Auto", title: "The pattern's usual path" },
  { value: "normal", label: "Normal", title: "Up on the inside, down further out" },
  { value: "reverse", label: "Reverse", title: "Up on the outside, down on the inside" },
  { value: "column", label: "Column", title: "Up and down on the outside" },
];

/** Floating parameter editor opened by clicking a throw tile in the sidebar or a prop in the 3D scene. */
export class ThrowPopover {
  private readonly el: HTMLDivElement;
  private target?: ThrowPopoverTarget;
  private scope: "slot" | "value" = "value";
  private draggedPos?: { left: number; top: number };

  constructor() {
    this.el = document.createElement("div");
    this.el.id = "throw-popover";
    this.el.className = "throw-popover";
    this.el.setAttribute("role", "dialog");
    this.el.setAttribute("aria-label", "Throw settings");
    this.el.hidden = true;
    document.body.append(this.el);

    document.addEventListener("pointerdown", event => {
      if (this.el.hidden) return;
      const node = event.target as Node | null;
      if (node && this.el.contains(node)) return;
      if (node instanceof Element && node.closest(".throw-tile")) return;
      this.close();
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !this.el.hidden) this.close();
    });
  }

  public isOpen(): boolean {
    return !this.el.hidden;
  }

  public close(): void {
    const prev = this.target;
    this.el.hidden = true;
    this.target = undefined;
    this.draggedPos = undefined;
    prev?.onClose?.();
  }

  public open(target: ThrowPopoverTarget): void {
    const wasOpen = !this.el.hidden;
    this.target?.onClose?.();
    this.target = target;
    const slots = patternSlots(target.pattern);
    const slotInfo = slots[target.slot];
    if (!slotInfo) {
      this.close();
      return;
    }
    // Always start on "only this throw", so editing one club never changes its siblings;
    // "All <n>s" is one click away when that is what's wanted.
    this.scope = "slot";
    this.render();
    this.el.hidden = false;
    // Keep the user's dragged position while clicking through tiles; reset once closed.
    if (wasOpen && this.draggedPos) {
      this.clampPosition(this.draggedPos.left, this.draggedPos.top);
    } else {
      this.draggedPos = undefined;
      this.position(target.anchorX, target.anchorY);
    }
  }

  private clampPosition(rawLeft: number, rawTop: number): { left: number; top: number } {
    const pad = 12;
    const rect = this.el.getBoundingClientRect();
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    const left = Math.round(Math.min(Math.max(pad, rawLeft), maxLeft));
    const top = Math.round(Math.min(Math.max(pad, rawTop), maxTop));
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
    return { left, top };
  }

  private position(x: number, y: number): void {
    this.clampPosition(x + 10, y + 10);
  }

  private render(): void {
    const target = this.target;
    if (!target) return;
    const slots = patternSlots(target.pattern);
    const slotInfo = slots[target.slot];
    if (!slotInfo) return;

    const sameValueSlots = slots.filter(s => s.label === slotInfo.label);
    const current: ThrowOverride = target.pattern.throwOverrides?.[target.slot] ?? {};
    const title = sameValueSlots.length > 1
      ? `Throw ${slotInfo.label} (#${target.slot + 1})`
      : `Throw ${slotInfo.label}`;

    this.el.innerHTML = "";

    const head = document.createElement("div");
    head.className = "throw-popover-head";
    head.addEventListener("pointerdown", event => {
      if (event.button !== 0 || (event.target as Element | null)?.closest("button")) return;
      event.preventDefault();
      const rect = this.el.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      head.setPointerCapture(event.pointerId);
      head.classList.add("is-dragging");
      const onMove = (moveEvent: PointerEvent) => {
        this.draggedPos = this.clampPosition(moveEvent.clientX - offsetX, moveEvent.clientY - offsetY);
      };
      const onUp = () => {
        head.classList.remove("is-dragging");
        head.removeEventListener("pointermove", onMove);
        head.removeEventListener("pointerup", onUp);
        head.removeEventListener("pointercancel", onUp);
      };
      head.addEventListener("pointermove", onMove);
      head.addEventListener("pointerup", onUp);
      head.addEventListener("pointercancel", onUp);
    });
    const strong = document.createElement("strong");
    strong.textContent = title;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "throw-popover-close";
    closeBtn.setAttribute("aria-label", "Close throw settings");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => this.close());
    head.append(strong, closeBtn);
    this.el.append(head);

    if (sameValueSlots.length > 1) {
      const scopeRow = document.createElement("div");
      scopeRow.className = "throw-popover-scope";
      const makeScopeBtn = (mode: "slot" | "value", text: string) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = text;
        btn.setAttribute("aria-pressed", String(this.scope === mode));
        btn.addEventListener("click", () => {
          this.scope = mode;
          this.render();
        });
        return btn;
      };
      scopeRow.append(
        makeScopeBtn("slot", `Only #${target.slot + 1}`),
        makeScopeBtn("value", `All ${slotInfo.label}`),
      );
      this.el.append(scopeRow);
    }

    const applyPatch = (patch: Partial<ThrowOverride>) => {
      const next: Record<number, ThrowOverride> = { ...(target.pattern.throwOverrides ?? {}) };
      const targetSlots = this.scope === "value" ? sameValueSlots.map(s => s.slot) : [target.slot];
      for (const s of targetSlots) {
        const merged = cleanOverride({ ...(next[s] ?? {}), ...patch });
        if (merged) next[s] = merged;
        else delete next[s];
      }
      target.pattern.throwOverrides = Object.keys(next).length > 0 ? next : undefined;
      target.onChange(next);
    };

    const grid = document.createElement("div");
    grid.className = "throw-popover-grid";

    // Style
    const styleLabel = document.createElement("label");
    styleLabel.textContent = "Style";
    const styleSelect = document.createElement("select");
    for (const opt of STYLE_OPTIONS) {
      const el = document.createElement("option");
      el.value = opt.value;
      el.textContent = opt.label;
      if ((current.style ?? "") === opt.value) el.selected = true;
      styleSelect.append(el);
    }
    styleSelect.addEventListener("change", () => {
      applyPatch({ style: (styleSelect.value || undefined) as ThrowOverride["style"] });
    });
    grid.append(styleLabel, styleSelect);

    // Spin (clubs only): 1-click button strip (Auto, 0..5)
    if (target.propType === "club") {
      const spinLabel = document.createElement("label");
      spinLabel.textContent = "Spins";
      const spinRow = document.createElement("div");
      spinRow.className = "throw-popover-btns";
      spinRow.setAttribute("role", "group");
      spinRow.setAttribute("aria-label", "Club spins");
      for (const opt of SPIN_OPTIONS) {
        const btn = document.createElement("button");
        btn.type = "button";
        if (opt.value === undefined) btn.className = "throw-popover-auto";
        btn.textContent = opt.label;
        btn.title = opt.title;
        btn.setAttribute("aria-pressed", String(current.spin === opt.value));
        btn.addEventListener("click", () => {
          applyPatch({ spin: opt.value });
          this.render();
        });
        spinRow.append(btn);
      }
      grid.append(spinLabel, spinRow);
    }

    // Path: 1-click button strip. A throw that crosses cannot go up and down in a column.
    const pathLabel = document.createElement("label");
    pathLabel.textContent = "Path";
    const pathRow = document.createElement("div");
    pathRow.className = "throw-popover-btns";
    pathRow.setAttribute("role", "group");
    pathRow.setAttribute("aria-label", "Throw path");
    for (const opt of PATH_OPTIONS) {
      if (opt.value === "column" && !slotInfo.sameHand) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      if (opt.value === undefined) btn.className = "throw-popover-auto";
      btn.textContent = opt.label;
      btn.title = opt.title;
      btn.setAttribute("aria-pressed", String(current.path === opt.value));
      btn.addEventListener("click", () => {
        applyPatch({ path: opt.value });
        this.render();
      });
      pathRow.append(btn);
    }
    grid.append(pathLabel, pathRow);

    this.el.append(grid);

    const foot = document.createElement("div");
    foot.className = "throw-popover-foot";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.textContent = "Reset";
    resetBtn.addEventListener("click", () => {
      applyPatch({ style: undefined, spin: undefined, path: undefined });
      this.render();
    });
    foot.append(resetBtn);

    this.el.append(foot);
  }
}
