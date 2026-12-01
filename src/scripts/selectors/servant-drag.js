/* ============================================
   SERVANT DRAG REORDER
   ============================================ */
export const ServantDrag = {
  dragIndex: null,
  holdTimer: null,
  isDragging: false,
  _callbacks: null,
  _boundMove: null,
  _boundEnd: null,

  init(callbacks = null) {
    this._callbacks = callbacks;
    this._boundMove = (e) => this.onHoldMove(e);
    this._boundEnd = () => this.onHoldEnd();
    const grid = document.getElementById("servantGrid");
    if (!grid) return;
    grid.addEventListener("mousedown", (e) => this.onHoldStart(e));
    grid.addEventListener("touchstart", (e) => this.onHoldStart(e), { passive: false });
  },

  onHoldStart(e) {
    // Don't interfere with inputs/selects/checkboxes/labels
    if (e.target.closest("input, select, option, label")) return;

    const slot = e.target.closest(".servant-slot:not(.servant-add-slot)");
    if (!slot || slot.dataset.slotIndex === undefined) return;
    const index = parseInt(slot.dataset.slotIndex);
    if (isNaN(index)) return;

    // Prevent native image drag on desktop
    if (e.type === "mousedown") e.preventDefault();

    this.dragIndex = index;
    this.isDragging = false;

    document.addEventListener("mousemove", this._boundMove);
    document.addEventListener("touchmove", this._boundMove, { passive: false });
    document.addEventListener("mouseup", this._boundEnd);
    document.addEventListener("touchend", this._boundEnd);

    this.holdTimer = setTimeout(() => {
      this.isDragging = true;
      slot.classList.add("dragging");
    }, 300);
  },

  onHoldMove(e) {
    if (!this.isDragging) return;
    e.preventDefault();

    const grid = document.getElementById("servantGrid");
    if (!grid) return;
    const touch = e.touches ? e.touches[0] : e;
    const target = document.elementFromPoint(touch.clientX, touch.clientY);
    const slot = target ? target.closest(".servant-slot") : null;

    grid.querySelectorAll(".servant-slot.drag-over").forEach((s) => s.classList.remove("drag-over"));
    if (slot && slot.dataset.slotIndex !== undefined) {
      const targetIndex = parseInt(slot.dataset.slotIndex);
      if (targetIndex !== this.dragIndex) {
        slot.classList.add("drag-over");
      }
    }
  },

  onHoldEnd() {
    clearTimeout(this.holdTimer);
    document.removeEventListener("mousemove", this._boundMove);
    document.removeEventListener("touchmove", this._boundMove);
    document.removeEventListener("mouseup", this._boundEnd);
    document.removeEventListener("touchend", this._boundEnd);

    if (!this.isDragging) {
      this.dragIndex = null;
      return;
    }

    const grid = document.getElementById("servantGrid");
    if (grid) {
      const dragOver = grid.querySelector(".servant-slot.drag-over");
      if (dragOver && this.dragIndex !== null) {
        const targetIndex = parseInt(dragOver.dataset.slotIndex);
        if (!isNaN(targetIndex) && targetIndex !== this.dragIndex) {
          this._callbacks?.onSwap?.(this.dragIndex, targetIndex);
        }
      }

      grid.querySelectorAll(".servant-slot").forEach((s) => {
        s.classList.remove("dragging", "drag-over");
      });
    }
    this.dragIndex = null;
    this.isDragging = false;
  },
};
