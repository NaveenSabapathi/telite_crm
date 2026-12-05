import { createRoot } from "react-dom/client";
import { Application } from "./native/Privacy";
import "./style.css";
import "./enterprise/style.css";
createRoot(document.getElementById("root")!).render(<Application />);
