import "./style.css";
import { fetchMe } from "./api";
import { renderLogin } from "./login";
import { renderPosting } from "./postingPage";

const main = async (root: HTMLElement): Promise<void> => {
  const me = await fetchMe();
  if (me.status === "signed-in") renderPosting(root, me.user);
  else renderLogin(root, me.status === "error" ? me.message : "");
};

const root = document.getElementById("app");
if (!root) throw new Error("app root element not found");
void main(root);
