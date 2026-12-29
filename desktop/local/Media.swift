import Foundation
import AVFoundation
import CoreImage

enum Fault: Error { case video, audio, invalid, encode, timing }
let args=CommandLine.arguments
let tick=CMTime(value:1,timescale:30)
func url(_ s:String)->URL {URL(fileURLWithPath:s)}
func time(_ n:Int)->CMTime { CMTime(value:Int64(n),timescale:30) }
func asset(_ path:String)->AVURLAsset {AVURLAsset(url:url(path),options:[AVURLAssetPreferPreciseDurationAndTimingKey:true])}
func runExport(_ src:AVAsset,_ dest:String,_ comp:AVVideoComposition?=nil) throws {
 guard let job=AVAssetExportSession(asset:src,presetName:comp==nil ? AVAssetExportPresetPassthrough:AVAssetExportPresetHighestQuality) else {throw Fault.encode}
 job.outputURL=url(dest);job.outputFileType = .mp4;job.shouldOptimizeForNetworkUse=true
 job.videoComposition=comp
 let done=DispatchSemaphore(value:0)
 job.exportAsynchronously{done.signal()};done.wait()
 if let err=job.error {throw err}
 guard job.status == .completed else{throw Fault.encode}
}
func inspect(_ path:String) throws{
 let a=asset(path)
 guard let track=a.tracks(withMediaType:.video).first else{throw Fault.video}
 let reader=try AVAssetReader(asset:a)
 let output=AVAssetReaderTrackOutput(track:track,outputSettings:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
 reader.add(output);guard reader.startReading() else{throw Fault.video}
 var frames=0
 while let sample=output.copyNextSampleBuffer(){
  guard CMSampleBufferGetImageBuffer(sample) != nil,abs(CMSampleBufferGetPresentationTimeStamp(sample).seconds-Double(frames)/30)<0.002 else{throw Fault.timing}
  frames+=1
 }
 guard reader.status == .completed,frames>0 else{throw Fault.video}
 let sound=a.tracks(withMediaType:.audio).first
 let result:[String:Any]=["width":Int(track.naturalSize.width),"height":Int(track.naturalSize.height),"frames":frames,"audio":sound != nil,"seconds":track.timeRange.duration.seconds,"audioSeconds":sound?.timeRange.duration.seconds ?? 0]
 FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:result))
}
func normalize(_ src:String,_ dest:String)throws{
 let file=asset(src)
 guard let track=file.tracks(withMediaType:.video).first,file.duration.seconds<=3600 else{throw Fault.video}
 let rect=CGRect(origin:.zero,size:track.naturalSize).applying(track.preferredTransform)
 let scale=1280/max(rect.width,rect.height)
 let comp=AVMutableVideoComposition()
 comp.renderSize=CGSize(width:floor(rect.width*scale/2)*2,height:floor(rect.height*scale/2)*2)
 comp.frameDuration=tick
 let shot=AVMutableVideoCompositionInstruction()
 shot.timeRange=CMTimeRange(start:.zero,duration:file.duration)
 let layer=AVMutableVideoCompositionLayerInstruction(assetTrack:track)
 layer.setTransform(track.preferredTransform.concatenating(CGAffineTransform(translationX:-rect.minX,y:-rect.minY)).concatenating(CGAffineTransform(scaleX:scale,y:scale)),at:.zero)
 shot.layerInstructions=[layer];comp.instructions=[shot]
 try runExport(file,dest,comp)
 try inspect(dest)
}
func exact(_ count:Int)throws->Data{
 var data=Data()
 while data.count<count{
  guard let part=try FileHandle.standardInput.read(upToCount:count-data.count),!part.isEmpty else{throw Fault.invalid}
  data.append(part)
 }
 return data
}
func encode(_ path:String,_ w:Int,_ h:Int,_ count:Int)throws{
 let writer=try AVAssetWriter(outputURL:url(path),fileType:.mp4)
 let inp=AVAssetWriterInput(mediaType:.video,outputSettings:[AVVideoCodecKey:AVVideoCodecType.h264,AVVideoWidthKey:w,AVVideoHeightKey:h,AVVideoCompressionPropertiesKey:[AVVideoAverageBitRateKey:8_000_000,AVVideoExpectedSourceFrameRateKey:30,AVVideoAllowFrameReorderingKey:false]])
 let adapter=AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:inp,sourcePixelBufferAttributes:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA,kCVPixelBufferWidthKey as String:w,kCVPixelBufferHeightKey as String:h])
 writer.add(inp);guard writer.startWriting() else{throw Fault.encode}
 writer.startSession(atSourceTime:.zero)
 let ctx=CIContext()
 for n in 0..<count{
  try autoreleasepool{
   let bytes=try exact(4).reduce(0){$0*256+Int($1)}
   guard bytes>0,bytes<12582912,let image=CIImage(data:try exact(bytes)),image.extent.width==CGFloat(w),image.extent.height==CGFloat(h) else{throw Fault.invalid}
   let limit=Date().addingTimeInterval(30)
   while !inp.isReadyForMoreMediaData {guard writer.status == .writing,Date()<limit else{throw Fault.encode};Thread.sleep(forTimeInterval:0.002)}
   var buf:CVPixelBuffer?
   guard let pool=adapter.pixelBufferPool,CVPixelBufferPoolCreatePixelBuffer(nil,pool,&buf)==0,let b=buf else{throw Fault.encode}
   ctx.render(image,to:b)
   guard adapter.append(b,withPresentationTime:time(n)) else{throw Fault.encode}
  }
 }
 writer.endSession(atSourceTime:time(count));inp.markAsFinished()
 let done=DispatchSemaphore(value:0);writer.finishWriting{done.signal()};done.wait()
 guard writer.status == .completed else{throw Fault.encode}
}
func mux(_ video:String,_ sound:String,_ first:Int,_ dest:String)throws{
 let v=asset(video),a=asset(sound),out=AVMutableComposition()
 guard let vt=v.tracks(withMediaType:.video).first,let at=a.tracks(withMediaType:.audio).first else{throw Fault.audio}
 let start=CMTimeMaximum(time(first),at.timeRange.start)
 let len=CMTimeMinimum(vt.timeRange.duration-(start-time(first)),at.timeRange.end-start)
 guard len.seconds>0 else{throw Fault.audio}
 try out.insertTimeRange(vt.timeRange,of:v,at:.zero)
 guard let music=out.addMutableTrack(withMediaType:.audio,preferredTrackID:kCMPersistentTrackID_Invalid) else{throw Fault.audio}
 try music.insertTimeRange(CMTimeRange(start:start,duration:len),of:at,at:start-time(first))
 let gap=vt.timeRange.duration-music.timeRange.end
 guard gap.seconds<=0.05 else{throw Fault.audio}
 let params=AVMutableAudioMixInputParameters(track:music)
 if gap.seconds>0{
  let end=music.timeRange.end
  try music.insertTimeRange(CMTimeRange(start:at.timeRange.start,duration:gap),of:at,at:end)
  params.setVolume(0,at:end)
 }
 let mix=AVMutableAudioMix();mix.inputParameters=[params]
 let reader=try AVAssetReader(asset:out)
 let writer=try AVAssetWriter(outputURL:url(dest),fileType:.mp4)
 guard let movie=out.tracks(withMediaType:.video).first,let fmt=vt.formatDescriptions.first else{throw Fault.video}
 let vr=AVAssetReaderTrackOutput(track:movie,outputSettings:nil)
 let ar=AVAssetReaderAudioMixOutput(audioTracks:[music],audioSettings:[AVFormatIDKey:kAudioFormatLinearPCM,AVSampleRateKey:44100,AVNumberOfChannelsKey:2])
 ar.audioMix=mix
 let vw=AVAssetWriterInput(mediaType:.video,outputSettings:nil,sourceFormatHint:fmt as! CMFormatDescription)
 let aw=AVAssetWriterInput(mediaType:.audio,outputSettings:[AVFormatIDKey:kAudioFormatMPEG4AAC,AVSampleRateKey:44100,AVNumberOfChannelsKey:2,AVEncoderBitRateKey:160000])
 reader.add(vr);reader.add(ar);writer.add(vw);writer.add(aw)
 guard reader.startReading(),writer.startWriting() else{throw Fault.encode}
 writer.startSession(atSourceTime:.zero)
 var active:[(AVAssetReaderOutput,AVAssetWriterInput)]=[(vr,vw),(ar,aw)]
 var deadline=Date().addingTimeInterval(30)
 while !active.isEmpty{
  guard writer.status == .writing,reader.status != .failed,Date()<deadline else{throw Fault.encode}
  var progressed=false
  for i in active.indices.reversed(){
   let (r,w)=active[i]
   if !w.isReadyForMoreMediaData{continue}
   progressed=true
   if let sample=r.copyNextSampleBuffer(){
    guard w.append(sample) else{throw Fault.encode}
   }else{w.markAsFinished();active.remove(at:i)}
  }
  if progressed{deadline=Date().addingTimeInterval(30)}else{Thread.sleep(forTimeInterval:0.002)}
 }
 guard reader.status == .completed else{throw Fault.encode}
 writer.endSession(atSourceTime:vt.timeRange.duration)
 let done=DispatchSemaphore(value:0)
 writer.finishWriting{done.signal()};done.wait()
 guard writer.status == .completed else{throw Fault.encode}
}
do{
 switch args[1]{
 case "normalize":try normalize(args[2],args[3])
 case "inspect":try inspect(args[2])
 case "encode":try encode(args[2],Int(args[3])!,Int(args[4])!,Int(args[5])!)
 case "mux":try mux(args[2],args[3],Int(args[4])!,args[5])
 default:throw Fault.invalid
 }
}catch{FileHandle.standardError.write(Data("Media processing failed: \(error)".utf8));exit(1)}
