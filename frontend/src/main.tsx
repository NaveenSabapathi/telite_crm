import { createRoot } from "react-dom/client";
import { Feedback } from "./components/Feedback";
import { Application } from "./native/Privacy";
import "./style.css";
import "./enterprise/style.css";
createRoot(document.getElementById("root")!).render(
  <Feedback>
    <Application />
  </Feedback>,
);
