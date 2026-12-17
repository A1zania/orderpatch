import "pretendard/dist/web/variable/pretendardvariable.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./style.css";
export const metadata = { title: "OrderPatch · 주문 변경 검토" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
