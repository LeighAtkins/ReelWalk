"use client";

export function SkipLink() {
  return (
    <a href="#main-content" className="skip-link" onClick={() => {
      // Other route layouts also expose a main landmark. Give it the fragment
      // target before the browser follows the link.
      const main = document.querySelector("main");
      if (main && !document.getElementById("main-content")) {
        main.id = "main-content";
        main.tabIndex = -1;
      }
    }}>Skip to main content</a>
  );
}
