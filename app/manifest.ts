import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {name:"Pronostici",short_name:"Pronostici",start_url:"/",display:"standalone",background_color:"#0B0E14",theme_color:"#0B0E14",
    icons:[{src:"/pwa-icon/192",sizes:"192x192",type:"image/png"},{src:"/pwa-icon/512",sizes:"512x512",type:"image/png",purpose:"any"}]};
}
