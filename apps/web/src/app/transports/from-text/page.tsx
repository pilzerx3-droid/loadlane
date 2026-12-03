import { redirect } from "next/navigation";

// Creating a transport from a pasted e-mail now lives at the top of the new-transport page.
export default function Page(): never {
  redirect("/transports/new");
}
