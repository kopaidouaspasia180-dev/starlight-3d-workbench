"""UE editor Python. Only build in a fresh per-job project."""
import unreal as u
from pathlib import Path
import json,hashlib,traceback
root=Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir())).resolve()
tools=u.AssetToolsHelpers.get_asset_tools()
assets=u.EditorAssetLibrary
actors=u.get_editor_subsystem(u.EditorActorSubsystem)
levels=u.get_editor_subsystem(u.LevelEditorSubsystem)
base='/Game/Lift'
def log(msg):
    (root/'assembly.log').write_text(str(msg))
def load(name,rig=False):
    log('Import '+name)
    task=u.AssetImportTask()
    opts=u.FbxImportUI()
    opts.set_editor_properties(dict(automated_import_should_detect_type=False,import_mesh=True,
        import_materials=True,import_textures=True,import_as_skeletal=rig,import_animations=rig,
        create_physics_asset=False,mesh_type_to_import=u.FBXImportType.FBXIT_SKELETAL_MESH if rig else u.FBXImportType.FBXIT_STATIC_MESH))
    if rig:
        opts.anim_sequence_import_data.set_editor_properties(dict(use_default_sample_rate=False,custom_sample_rate=fps))
    else:
        opts.static_mesh_import_data.set_editor_properties(dict(combine_meshes=True,auto_generate_collision=False,convert_scene=True))
        for prop in ('generate_lightmap_u_vs','generate_lightmap_uvs'):
            if hasattr(opts.static_mesh_import_data,prop):
                opts.static_mesh_import_data.set_editor_property(prop,False)
                break
    task.set_editor_properties(dict(filename=str(root/(name+'.fbx')),destination_path=base+'/'+name,
        destination_name=name,automated=True,save=True,replace_existing=False,options=opts))
    tools.import_asset_tasks([task])
    objects=task.get_objects()
    if rig:
        mesh=next(a for a in objects if isinstance(a,u.SkeletalMesh))
        skeleton=mesh.get_editor_property('skeleton')
        if not skeleton or not assets.save_loaded_asset(skeleton,only_if_is_dirty=False):raise ValueError('Skeleton '+name)
        anim=next((a for a in objects if isinstance(a,u.AnimSequence)),None)
        if not anim:
            anim=u.load_object(None,base+'/'+name+'/'+name+'_Anim.'+name+'_Anim')
        if not isinstance(anim,u.AnimSequence):raise ValueError('Animation asset not found '+name)
        if not assets.save_loaded_asset(anim,only_if_is_dirty=False):raise ValueError('Animation save '+name)
        if abs(anim.get_play_length()-(count-1)/fps)>.015:raise ValueError('Animation length '+str(anim.get_play_length()))
        actor=actors.spawn_actor_from_class(u.SkeletalMeshActor,u.Vector())
        comp=actor.get_component_by_class(u.SkeletalMeshComponent)
        comp.set_skeletal_mesh_asset(mesh)
        comp.set_editor_property('bounds_scale',5.)
        section=seq.add_possessable(actor).add_track(u.MovieSceneSkeletalAnimationTrack).add_section()
        params=section.get_editor_property('params')
        params.set_editor_property('animation',anim)
        section.set_editor_property('params',params)
        section.set_range(0,count)
    else:
        mesh=next(a for a in objects if isinstance(a,u.StaticMesh))
        actor=actors.spawn_actor_from_object(mesh,u.Vector())
        actor.get_component_by_class(u.StaticMeshComponent).set_mobility(u.ComponentMobility.MOVABLE)
    actor.set_actor_label(name)
    return actor
def point(v,f=100):
    return u.Vector(v[0]*f,-v[1]*f,v[2]*f)
def rot(q):
    w,x,y,z=q
    return u.Quat(-x,y,-z,w).rotator()
def bind(actor,key,cam=False):
    binding=seq.add_possessable(actor)
    section=binding.add_track(u.MovieScene3DTransformTrack).add_section()
    section.set_range(0,count)
    channels=section.get_all_channels()
    if len(channels)!=9:raise ValueError('Transform channels')
    for frame in data['frames']:
        n=frame['frame']
        if key is None:
            values=[0]*6+[1 if frame['roof'] else .00001]*3
        else:
            o=frame['objects'][key]
            pos=point(o['loc'])
            if cam:
                m=o['matrix']
                direction=[-r[2]+frame['shift']*data['sensorWidth']/frame['lens']*r[0] for r in m[:3]]
                r=u.MathLibrary.make_rot_from_xz(point(direction,1),point([v[1] for v in m[:3]],1))
            else:r=rot(o['quat'])
            values=[pos.x,pos.y,pos.z,r.roll,r.pitch,r.yaw]+(o['scale'] if o['visible'] else [.00001]*3)
        for c,v in zip(channels,values):c.add_key(u.FrameNumber(n),float(v),interpolation=u.MovieSceneKeyInterpolation.CONSTANT)
    return binding
def build():
    global seq,data
    data=json.loads((root/'manifest.json').read_text())
    global count,fps
    count,fps=data['count'],data['fps']
    if (count,fps) not in [(531,25),(480,30)] or len(data['frames'])!=count:raise ValueError('Timeline')
    for filename,h in data['files'].items():
        if Path(filename).name!=filename or hashlib.sha256((root/filename).read_bytes()).hexdigest()!=h:raise ValueError(filename)
    u.SystemLibrary.execute_console_command(None,'Interchange.FeatureFlags.Import.FBX 0')
    if assets.does_asset_exist(base+'/Workshop') or not levels.new_level(base+'/Workshop'):raise RuntimeError('Need a new map')
    seq=tools.create_asset('Sequence',base,u.LevelSequence,u.LevelSequenceFactoryNew())
    seq.set_display_rate(u.FrameRate(fps,1))
    seq.set_playback_start(0)
    seq.set_playback_end(count)
    load('Workshop')
    bind(load('Roof'),None)
    for actor in ('Helper','Supervisor'):load(actor,True)
    for name,key in data['parts'].items():bind(load(name),key)
    log('Camera')
    cam=actors.spawn_actor_from_class(u.CineCameraActor,u.Vector())
    comp=cam.get_cine_camera_component()
    film=comp.get_editor_property('filmback')
    film.set_editor_properties(dict(sensor_width=30.,sensor_height=30.*16/9))
    comp.set_editor_property('filmback',film)
    focus=comp.get_editor_property('focus_settings')
    focus.set_editor_property('focus_method',u.CameraFocusMethod.DISABLE)
    comp.set_editor_property('focus_settings',focus)
    post=comp.get_editor_property('post_process_settings')
    post.set_editor_properties(dict(override_auto_exposure_method=True,auto_exposure_method=u.AutoExposureMethod.AEM_MANUAL,
        override_auto_exposure_apply_physical_camera_exposure=True,auto_exposure_apply_physical_camera_exposure=False,
        override_auto_exposure_bias=True,auto_exposure_bias=-4.15,override_motion_blur_amount=True,motion_blur_amount=0.,override_bloom_intensity=True,bloom_intensity=.05,
        override_ambient_occlusion_intensity=True,ambient_occlusion_intensity=1.))
    comp.set_editor_property('post_process_settings',post)
    comp.set_editor_property('post_process_blend_weight',1.)
    binding=bind(cam,data['camera'],True)
    cut=seq.add_track(u.MovieSceneCameraCutTrack).add_section()
    cut.set_range(0,count)
    cut.set_camera_binding_id(seq.get_binding_id(binding))
    component=seq.add_possessable(comp)
    component.set_parent(binding)
    lens=component.add_track(u.MovieSceneFloatTrack)
    lens.set_property_name_and_path('CurrentFocalLength','CurrentFocalLength')
    section=lens.add_section()
    section.set_range(0,count)
    channel=section.get_all_channels()[0]
    for f in data['frames']:channel.add_key(u.FrameNumber(f['frame']),f['lens'],interpolation=u.MovieSceneKeyInterpolation.CONSTANT)
    for light in data['lights']:
        a=actors.spawn_actor_from_class(u.RectLight,point(light['loc']))
        m=light['matrix']
        a.set_actor_rotation(u.MathLibrary.make_rot_from_x(point([-r[2] for r in m[:3]],1)),False)
        c=a.get_component_by_class(u.RectLightComponent)
        c.set_mobility(u.ComponentMobility.MOVABLE)
        c.set_intensity(light['energy']*1.7)
        c.set_attenuation_radius(2400.)
        c.set_cast_shadows(light['loc'][2]>5)
        if light['loc'][2]>5:
            # Tighten the footprint beneath boots and the worker's back.
            c.set_editor_properties(dict(shadow_bias=.18,shadow_slope_bias=.3,contact_shadow_length=.035))
        c.set_editor_property('specular_scale',.31)
        c.set_light_color(u.LinearColor(*light['color'],1))
        c.set_source_width(light['size']*100)
        c.set_source_height(light['size']*100)
    sky=actors.spawn_actor_from_class(u.DirectionalLight,u.Vector(0,0,580),u.MathLibrary.make_rot_from_x(u.Vector(-.39,.55,-.85)))
    sky.set_actor_label('Diffuse daylight')
    direct=sky.get_component_by_class(u.DirectionalLightComponent)
    direct.set_mobility(u.ComponentMobility.MOVABLE)
    direct.set_light_color(u.LinearColor(.93,.96,1.,1.))
    direct.set_intensity(3.2)
    direct.set_cast_shadows(False)
    # Fill unlit vertical surfaces and silhouettes in this enclosed workshop.
    for i,(location,target,intensity) in enumerate([
        ((0,-5,4),(0,8,2),2400),((6,3,5),(-6,5,2),1650),((-6,4,4),(6,4,2),1800),
        ((0,8,3),(0,-5,2),900),((2,0,-3),(2,0,2),1850),((4,-3,1.5),(2,0,1),380)]):
        direction=[b-a for a,b in zip(location,target)]
        fill=actors.spawn_actor_from_class(u.RectLight,point(location),u.MathLibrary.make_rot_from_x(point(direction,1)))
        fill.set_actor_label('Workshop bounce '+str(i))
        fc=fill.get_component_by_class(u.RectLightComponent)
        fc.set_mobility(u.ComponentMobility.MOVABLE)
        fc.set_intensity(intensity)
        fc.set_source_width(680.)
        fc.set_source_height(320.)
        fc.set_attenuation_radius(3000.)
        fc.set_cast_shadows(False)
        fc.set_editor_property('specular_scale',.14)
    log('MRQ')
    preset=tools.create_asset('Render',base,u.MoviePipelinePrimaryConfig,u.MoviePipelinePrimaryConfigFactory())
    output=preset.find_or_add_setting_by_class(u.MoviePipelineOutputSetting)
    output.set_editor_properties(dict(output_directory=u.DirectoryPath(path='{project_dir}/Frames'),file_name_format='Lift.{frame_number_rel}',
        output_resolution=u.IntPoint(*json.loads((root/'resolution.json').read_text())['size']),zero_pad_frame_numbers=4,use_custom_frame_rate=True,output_frame_rate=u.FrameRate(fps,1)))
    preset.find_or_add_setting_by_class(u.MoviePipelineImageSequenceOutput_PNG)
    preset.find_or_add_setting_by_class(u.MoviePipelineDeferredPassBase)
    if not levels.save_current_level():raise RuntimeError('map save')
    assets.save_directory(base,only_if_is_dirty=True,recursive=True)
    for name in ['Workshop','Sequence','Render']:
        if not assets.does_asset_exist(base+'/'+name):raise ValueError(name)
    log('Complete')
    (root/'assembled.json').write_text(json.dumps(dict(source=data['source'],bindings=len(seq.get_bindings()),frames=count)))
try:build()
except Exception:
    log(traceback.format_exc())
    raise
