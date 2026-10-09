import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@blocknote/mantine/style.css";
import "./styles.css";
import { App } from "./App";
import { Guard } from "./Guard";
import { SmoothCaret } from "./SmoothCaret";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Guard full>
      <App />
      <SmoothCaret />
    </Guard>
  </StrictMode>,
);
