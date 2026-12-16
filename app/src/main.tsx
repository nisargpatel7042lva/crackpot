import "./polyfill"; // must stay the first import: web3.js needs Buffer when it loads
import { createRoot } from "react-dom/client";
import App from "./App";
import "./style.css";

createRoot(document.getElementById("root")!).render(<App />);
