// Input is the project's silent, upright, constant-rate local proxy.
import Foundation
import Vision
import AVFoundation
enum Problem: Error { case input,decode,vision }
func positions() throws {
 let args=CommandLine.arguments
 guard args.count==4,let start=Int(args[2]),let end=Int(args[3]),start>=0,end>=start,end-start<=300 else {throw Problem.input}
 let source=AVURLAsset(url:URL(fileURLWithPath:args[1]))
 let read=try AVAssetReader(asset:source)
 guard let track=source.tracks(withMediaType:.video).first else {throw Problem.decode}
 let pipe=AVAssetReaderTrackOutput(track:track,outputSettings:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA])
 read.add(pipe)
 read.timeRange=CMTimeRange(start:CMTime(value:Int64(start),timescale:30),duration:CMTime(value:Int64(end-start+1),timescale:30))
 guard read.startReading() else{throw Problem.decode}
 var rows=[[String:Any]]()
 let joints:[VNHumanBodyPoseObservation.JointName]=[.nose,.neck,.leftShoulder,.leftElbow,.leftWrist,.rightShoulder,.rightElbow,.rightWrist,.leftHip,.leftKnee,.leftAnkle,.rightHip,.rightKnee,.rightAnkle,.root]
 while let sample=pipe.copyNextSampleBuffer(){
   let n=Int((CMSampleBufferGetPresentationTimeStamp(sample).seconds*30).rounded())
   guard n>=start && n<=end && ((n-start)%3==0 || n==end) else {continue}
   try autoreleasepool{
    let request=VNDetectHumanBodyPoseRequest()
    try VNImageRequestHandler(cmSampleBuffer:sample,orientation:.up,options:[:]).perform([request])
    var people=[[[Double]]]()
    for person in request.results ?? []{
      let pts=try person.recognizedPoints(.all)
      var row=[[Double]]()
      for key in joints{
        if let p=pts[key],p.confidence>0.28{row.append([p.x,p.y,Double(p.confidence)])}
        else{row.append([])}
      }
      people.append(row)
    }
    rows.append(["frame":n,"people":people])
   }
 }
 guard read.status == .completed && !rows.isEmpty else{throw Problem.decode}
 FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:rows))
}
do{try positions()}catch{FileHandle.standardError.write(Data("Pose detection failed \(error)".utf8));exit(1)}
