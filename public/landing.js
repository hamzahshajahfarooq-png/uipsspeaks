const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

if (!motion.matches && "IntersectionObserver" in window) {
  const elements = Array.from(document.querySelectorAll("[data-scroll-reveal]"));
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.dataset.scrollReveal = "shown";
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.18 });
  for (const element of elements) {
    element.dataset.scrollReveal = "waiting";
    observer.observe(element);
  }
  motion.addEventListener("change", ({ matches }) => {
    if (!matches) return;
    observer.disconnect();
    for (const element of elements) element.dataset.scrollReveal = "shown";
  });
}
