import type { Metadata, Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = {title:"Pronostici",description:"Pronostici calcistici pre-partita",manifest:"/manifest.webmanifest",appleWebApp:{capable:true,title:"Pronostici",statusBarStyle:"black-translucent"},icons:{apple:"/pwa-icon/180",icon:"/pwa-icon/192"}};
export const viewport: Viewport = {themeColor:"#0B0E14",viewportFit:"cover",width:"device-width",initialScale:1,maximumScale:1};
export default function L({children}:{children:React.ReactNode}){return <html lang="it"><body>{children}</body></html>}
