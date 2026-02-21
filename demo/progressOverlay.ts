export class ProgressOverlay {
  private container = document.getElementById("progress-container")!;
  private bar = document.getElementById("progress-bar")!;
  private hideTimer: number | null = null;

  constructor() {
    this.container = document.getElementById("progress-container")!;
    this.bar = document.getElementById("progress-bar")!;

    // Force object to top
    document.body.appendChild(this.container);
  }

  update(current: number, total: number, autoHide = true) {
    console.log("ProgressOverlay.update", current, total);

    const pct = total > 0 ? (current / total) * 100 : 0;
    this.bar.style.width = `${pct}%`;

    this.show();

    if (autoHide) {
      this.scheduleHide();
    }
  }


  show() {
    this.container.classList.add("visible");
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  hide() {
    this.container.classList.remove("visible");
  }

  private scheduleHide(delay = 1200) {
    this.hideTimer = window.setTimeout(() => {
      this.hide();
      this.hideTimer = null;
    }, delay);
  }
}
