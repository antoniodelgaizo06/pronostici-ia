import { ImageResponse } from "next/og";
export async function GET(_: Request, { params }: { params: Promise<{ size: string }> }) {
  const s = Math.min(1024, Math.max(64, Number((await params).size) || 512));
  return new ImageResponse(
    <div style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center",background:"#0B0E14"}}>
      <div style={{width:s*0.62,height:s*0.62,borderRadius:"50%",background:"#10B981",color:"#0B0E14",fontSize:s*0.4,fontWeight:800,display:"flex",alignItems:"center",justifyContent:"center"}}>P</div>
    </div>, { width: s, height: s });
}
