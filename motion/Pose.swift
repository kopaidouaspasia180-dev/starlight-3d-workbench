import Foundation
import Vision
import AVFoundation

let args = CommandLine.arguments
let movie = AVURLAsset(url: URL(fileURLWithPath: args[1]))
let generator = AVAssetImageGenerator(asset: movie)
generator.appliesPreferredTrackTransform = true
generator.maximumSize = CGSize(width: 960,height: 960)
generator.requestedTimeToleranceBefore = CMTime(value: 1,timescale: 60)
generator.requestedTimeToleranceAfter = generator.requestedTimeToleranceBefore
let fps = Double(args[2])!
let count = Int(args[3])!
let strideBy = Int(args[4])!
let joints: [VNHumanBodyPose3DObservation.JointName] = [.root,.spine,.centerShoulder,.centerHead,.leftShoulder,.leftElbow,.leftWrist,.rightShoulder,.rightElbow,.rightWrist,.leftHip,.leftKnee,.leftAnkle,.rightHip,.rightKnee,.rightAnkle]
var frames = [[String:Any]]()
if args.count == 11 {
    let rect = CGRect(x:Double(args[7])!, y:1-Double(args[10])!,width:Double(args[9])!-Double(args[7])!,height:Double(args[10])!-Double(args[8])!)
    var observation = VNDetectedObjectObservation(boundingBox:rect)
    let handler = VNSequenceRequestHandler()
    for f in stride(from:Int(args[6])!,to:count,by:strideBy) {
        let ok:Bool = autoreleasepool {
            do {
                let image = try generator.copyCGImage(at:CMTime(seconds:Double(f)/fps,preferredTimescale:60000),actualTime:nil)
                let request=VNTrackObjectRequest(detectedObjectObservation:observation)
                request.trackingLevel = .accurate
                try handler.perform([request],on:image)
                guard let found = request.results?.first as? VNDetectedObjectObservation,found.confidence >= 0.55 else{return false}
                let b=found.boundingBox
                frames.append(["frame":f,"rect":[b.minX,1-b.maxY,b.maxX,1-b.minY],"confidence":found.confidence])
                observation=found
                return true
            } catch {return false}
        }
        if !ok {break}
    }
} else {
for f in stride(from:0,to:count,by:strideBy) {
    autoreleasepool {
        do {
            let image = try generator.copyCGImage(at:CMTime(seconds: Double(f)/fps,preferredTimescale:60000),actualTime:nil)
            let req = VNDetectHumanBodyPose3DRequest()
            try VNImageRequestHandler(cgImage:image).perform([req])
            guard let body = req.results?.first else {return}
            let points = try joints.map { name -> [Double] in
                let p = try body.recognizedPoint(name).position.columns.3
                let xy = try body.pointInImage(name)
                return [Double(p.x),Double(p.y),Double(p.z),xy.x,1-xy.y]
            }
            frames.append(["frame":f,"points":points])
        } catch {
            if f == 0 {FileHandle.standardError.write(Data("\(error)".utf8))}
        }
    }
}
}
try JSONSerialization.data(withJSONObject:frames).write(to: URL(fileURLWithPath:args[5]),options:.atomic)
