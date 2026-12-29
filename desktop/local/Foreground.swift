import Foundation
import Vision
import AVFoundation
import CoreImage
enum Problem:Error {case invalid,missing}
func selectObject() throws{
 let args=CommandLine.arguments
 guard args.count==6,let f=Int(args[2]),let x=Double(args[3]),let y=Double(args[4]),(0...1).contains(x),(0...1).contains(y) else{throw Problem.invalid}
 let gen=AVAssetImageGenerator(asset:AVURLAsset(url:URL(fileURLWithPath:args[1])))
 gen.requestedTimeToleranceAfter = .zero
 gen.requestedTimeToleranceBefore = .zero
 let image=try gen.copyCGImage(at:CMTime(value:Int64(f),timescale:30),actualTime:nil)
 let req=VNGenerateForegroundInstanceMaskRequest()
 let handler=VNImageRequestHandler(cgImage:image,options:[:])
 try handler.perform([req])
 guard let obs=req.results?.first else{throw Problem.missing}
 let mask=obs.instanceMask
 guard CVPixelBufferGetPixelFormatType(mask)==kCVPixelFormatType_OneComponent8 else{throw Problem.invalid}
 let w=CVPixelBufferGetWidth(mask),h=CVPixelBufferGetHeight(mask),stride=CVPixelBufferGetBytesPerRow(mask)
 CVPixelBufferLockBaseAddress(mask,.readOnly)
 guard let data=CVPixelBufferGetBaseAddress(mask)?.assumingMemoryBound(to:UInt8.self) else{throw Problem.invalid}
 let sel=data[min(Int(y*Double(h)),h-1)*stride+min(Int(x*Double(w)),w-1)]
 CVPixelBufferUnlockBaseAddress(mask,.readOnly)
 guard sel>0,obs.allInstances.contains(Int(sel)) else{throw Problem.missing}
 let pixels=try obs.generateMaskedImage(ofInstances:IndexSet(integer:Int(sel)),from:handler,croppedToInstancesExtent:false)
 let frame=CIImage(cvPixelBuffer:pixels)
 let ctx=CIContext(options:[.useSoftwareRenderer:true])
 try ctx.writePNGRepresentation(of:frame,to:URL(fileURLWithPath:args[5]),format:.RGBA8,colorSpace:CGColorSpaceCreateDeviceRGB())
}
do {try selectObject()}catch{FileHandle.standardError.write(Data("Selection unavailable \(error)".utf8));exit(1)}
