import AppKit
import PDFKit
import Vision
import AVFoundation

struct Card: Decodable {
    let title: String
    let badge: String
    let caption: String
    let index: Int
    let lesson: Bool?
    let trail: [[CGFloat]]?
}
func draw(_ card:Card, _ dest:URL) throws {
    let bmp=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:1080,pixelsHigh:1920,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    let ctx=NSGraphicsContext(bitmapImageRep:bmp)!
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    NSGraphicsContext.current=ctx
    let gold=NSColor(srgbRed:1,green:0.81,blue:0.13,alpha:1)
    func panel(_ rect:NSRect,_ color:NSColor,_ radius:CGFloat=0){
        color.setFill(); NSBezierPath(roundedRect:rect,xRadius:radius,yRadius:radius).fill()
    }
    func text(_ str:String,_ rect:NSRect,_ size:CGFloat,_ weight:NSFont.Weight,_ color:NSColor,_ align:NSTextAlignment = .left){
        let para=NSMutableParagraphStyle()
        para.alignment=align;para.lineBreakMode = .byCharWrapping
        let font=NSFont.systemFont(ofSize:size,weight:weight)
        let attr:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:color,.paragraphStyle:para]
        (str as NSString).draw(with:rect,options:[.usesLineFragmentOrigin,.usesFontLeading],attributes:attr)
    }
    if card.lesson == true {
        func caption(_ value:String,_ y:CGFloat,_ size:CGFloat) {
            let font=NSFont.systemFont(ofSize:size,weight:.semibold)
            let label=value as NSString
            let attributes:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:NSColor.white,
                .strokeColor:NSColor.black.withAlphaComponent(0.94),.strokeWidth:7.0]
            let width=label.size(withAttributes:attributes).width
            let origin=NSPoint(x:(1080-width)/2,y:y)
            label.draw(at:origin,withAttributes:attributes)
            label.draw(at:origin,withAttributes:[.font:font,.foregroundColor:NSColor.white])
        }
        if card.index==0 {caption(card.title,1685,35)}
        if card.badge=="隔离示范" {caption("隔离示范  ·  距离仅作示意",1685,33)}
        caption(card.caption,187,44)
        if let samples=card.trail, let last=samples.last {
            let path=NSBezierPath()
            path.lineCapStyle = .round
            path.lineJoinStyle = .round
            for (i,p) in samples.enumerated() {
                let point=NSPoint(x:p[0]*1080,y:p[1]*1920)
                if i==0 {path.move(to:point)} else {path.line(to:point)}
            }
            NSColor.black.withAlphaComponent(0.55).setStroke()
            path.lineWidth=13
            path.stroke()
            gold.setStroke()
            path.lineWidth=7
            path.stroke()
            let x=last[0]*1080,y=last[1]*1920
            let link=NSBezierPath()
            link.move(to:NSPoint(x:x,y:y))
            link.line(to:NSPoint(x:738,y:464))
            link.line(to:NSPoint(x:790,y:464))
            link.lineWidth=5
            NSColor.black.withAlphaComponent(0.55).setStroke()
            link.stroke()
            link.lineWidth=2.6
            NSColor.white.setStroke()
            link.stroke()
            panel(NSRect(x:x-14,y:y-14,width:28,height:28),.black,14)
            panel(NSRect(x:x-10,y:y-10,width:20,height:20),gold,10)
            panel(NSRect(x:786,y:429,width:216,height:70),gold,3)
            text("板角轨迹",NSRect(x:786,y:431,width:216,height:61),39,.heavy,.black,.center)
        }
        ctx.flushGraphics()
        try bmp.representation(using:.png,properties:[:])!.write(to:dest)
        return
    }
    let ink=NSColor(srgbRed:0.025,green:0.05,blue:0.08,alpha:0.80)
    let w=min(951,CGFloat(card.title.count)*33+71)
    panel(NSRect(x:54,y:1736,width:w,height:76),ink,8)
    panel(NSRect(x:54,y:1736,width:8,height:76),gold)
    text(card.title,NSRect(x:83,y:1744,width:w-38,height:54),32,.semibold,.white)
    if !card.badge.isEmpty {
        panel(NSRect(x:54,y:1644,width:CGFloat(card.badge.count)*36+55,height:67),gold,6)
        text(card.badge,NSRect(x:78,y:1646,width:910,height:56),34,.bold,.black)
    }
    if !card.caption.isEmpty {
        let n=card.caption.count,lines=n>18 ? 2:1
        let h=CGFloat(72*lines+34)
        let width=lines==2 ? 990:min(994,CGFloat(n)*51+78)
        panel(NSRect(x:(1080-width)/2,y:352,width:width,height:h),ink,14)
        let mid=(n+1)/2
        let str=lines==1 ? card.caption:String(card.caption.prefix(mid))+"\n"+String(card.caption.dropFirst(mid))
        text(str,NSRect(x:43,y:352,width:994,height:h-18),n>36 ? 42:50,.bold,.white,.center)
    }
    ctx.flushGraphics()
    try bmp.representation(using:.png,properties:[:])!.write(to:dest)
}
func readPDF(_ path:String) throws {
    guard let doc=PDFDocument(url:URL(fileURLWithPath:path)) else {throw NSError(domain:"PDF",code:1)}
    var pages=[String]()
    for i in 0..<min(60,doc.pageCount) {
        guard let page=doc.page(at:i) else {continue}
        var str=page.string ?? ""
        if str.trimmingCharacters(in:.whitespacesAndNewlines).count<6 {
            str=try autoreleasepool {
                let img=page.thumbnail(of:NSSize(width:1740,height:2200),for:.mediaBox)
                guard let cg=img.cgImage(forProposedRect:nil,context:nil,hints:nil) else{return ""}
                let req=VNRecognizeTextRequest()
                req.recognitionLanguages=["zh-Hans","en-US"];req.recognitionLevel = .accurate
                try VNImageRequestHandler(cgImage:cg).perform([req])
                return (req.results ?? []).compactMap{$0.topCandidates(1).first?.string}.joined(separator:"\n")
            }
        }
        pages.append(str)
    }
    print(pages.joined(separator:"\n\n"))
}
// Only the reference's graphic elements are used over the new wide shot.
func replayArt(_ dir:URL) throws {
    guard let ref=NSImage(contentsOf:dir.appendingPathComponent("graphics.png")) else {throw NSError(domain:"graphic",code:1)}
    ref.size=NSSize(width:720,height:1280)
    func save(_ name:String,_ width:Int,_ height:Int,_ draw:()->Void) throws {
        let bmp=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:width,pixelsHigh:height,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        NSGraphicsContext.saveGraphicsState()
        defer {NSGraphicsContext.restoreGraphicsState()}
        let ctx=NSGraphicsContext(bitmapImageRep:bmp)!
        NSGraphicsContext.current=ctx
        NSColor.clear.setFill()
        NSRect(x:0,y:0,width:width,height:height).fill(using:.copy)
        draw()
        ctx.flushGraphics()
        try bmp.representation(using:.png,properties:[:])!.write(to:dir.appendingPathComponent(name+".png"))
    }
    for (index,label) in ["现场复现","慢放回看"].enumerated(){
        try save("title\(index)",720,1280){
            NSGraphicsContext.saveGraphicsState()
            let clip=NSBezierPath(roundedRect:NSRect(x:43,y:949,width:634,height:196),xRadius:40,yRadius:40)
            let points:[(CGFloat,CGFloat)]=[(100,1000),(112,980),(190,972),(207,980),(290,972),(304,980),(390,972),(402,980),(485,972),(502,980),(587,972),(610,992),(611,1003),(622,1005),(631,1032),(630,1070),(625,1105),(631,1133),(631,1175),(621,1207),(545,1208),(492,1205),(447,1209),(401,1205),(349,1209),(299,1204),(247,1208),(202,1205),(153,1209),(144,1203),(103,1190),(98,1159),(101,1103),(105,1084),(96,1063)]
            let sticker=NSBezierPath()
            for (i,p) in points.enumerated(){
                let v=NSPoint(x:p.0,y:1280-p.1)
                if i==0 {sticker.move(to:v)} else {sticker.line(to:v)}
            }
            sticker.close()
            clip.append(sticker)
            clip.addClip()
            ref.draw(at:.zero,from:.zero,operation:.copy,fraction:1)
            NSGraphicsContext.restoreGraphicsState()
            NSColor.black.withAlphaComponent(0.64).setFill()
            NSBezierPath(roundedRect:NSRect(x:44,y:1175,width:321,height:53),xRadius:9,yRadius:9).fill()
            (("三维模拟   /   "+label) as NSString).draw(at:NSPoint(x:61,y:1184),withAttributes:[.font:NSFont.systemFont(ofSize:26,weight:.bold),.foregroundColor:NSColor.white])
        }
    }
    // Dust rises from the two ground contacts and spreads close to the floor.
    for n in 0..<480 {
        try autoreleasepool {
            try save(String(format:"dust-%04d",n),360,165){
                let t=n<160 ? Double(n-75)/30 : Double(n-359)/148
                if t<0 {return}
                for i in 0..<38 {
                    let age=t-Double(i%7)*0.019
                    if age<0 {continue}
                    let secondary=i>28
                    let width=(secondary ? 17.0:25.0)+44*sqrt(age)
                    let alpha=(secondary ? 0.16:0.29)*min(1,age*14)*exp(-age*1.15)
                    let shift=Double(i)*5.04
                    let x=(secondary ? 241.0:184.0)+(secondary ? 28.0 : -45.0)*age+sin(shift)*(14+41*sqrt(age))
                    let y=55+34*sqrt(age)+cos(shift*1.6)*(6+16*sqrt(age))
                    let c=NSColor(srgbRed:0.93,green:0.92,blue:0.89,alpha:alpha)
                    let gradient=NSGradient(starting:c,ending:c.withAlphaComponent(0))!
                    gradient.draw(in:NSRect(x:x-width,y:y-0.60*width,width:width*2,height:width*1.2),relativeCenterPosition:.zero)
                }
            }
        }
    }
}

let args=CommandLine.arguments
do {
    if args[1]=="pdf"{try readPDF(args[2])}
    else if args[1]=="replay"{try replayArt(URL(fileURLWithPath:args[2]))}
    else if args[1]=="voice" {
        let synth=AVSpeechSynthesizer()
        let say=AVSpeechUtterance(string:try String(contentsOfFile:args[2],encoding:.utf8))
        say.voice=AVSpeechSynthesisVoice(language:"zh-CN"); say.rate=0.49
        var file:AVAudioFile?
        var done=false
        synth.write(say){ buffer in
            guard let pcm=buffer as? AVAudioPCMBuffer, pcm.frameLength>0 else {done=true;return}
            do{
                if file==nil {file=try AVAudioFile(forWriting:URL(fileURLWithPath:args[3]),settings:pcm.format.settings)}
                try file?.write(from:pcm)
            }catch{done=true}
        }
        let limit=Date().addingTimeInterval(30)
        while !done && Date()<limit{RunLoop.current.run(until:Date().addingTimeInterval(0.025))}
        if !done || (file?.length ?? 0)<500 {exit(2)}
        file=nil
    } else {
        let dir=URL(fileURLWithPath:args[2])
        let cards=try JSONDecoder().decode([Card].self,from:Data(contentsOf:dir.appendingPathComponent("cards.json")))
        for card in cards {try autoreleasepool { try draw(card,dir.appendingPathComponent("c\(card.index).png")) }}
    }
} catch {fputs(error.localizedDescription,stderr);exit(1)}
