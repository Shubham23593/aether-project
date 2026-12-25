import "./globals.css";
import { ToastProvider } from "../components/ToastProvider";

export const metadata = {
  title: "Aether",
  description: "A clear, step-by-step workspace turning project documents into verified code maps."
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
