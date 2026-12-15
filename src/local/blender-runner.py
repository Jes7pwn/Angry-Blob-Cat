# blender-runner.py
# ------------------------------------------------------------
# 🧱 Runs INSIDE Blender (hidden, no window) for src/local/blender.js.
#
#   blender.exe -b [workshop.blend] --factory-startup --python blender-runner.py -- job.json
#
# job.json says what to do, in this order:
#   1. "new": true          start from an empty scene
#   2. "import": "C:\\...glb" bring a 3D file into the scene
#   3. "code": "file.py"     run the cat's Python (bpy) script
#      "edits": [...]        or: objects you moved in the 3D viewer (name + new place)
#   4. save the scene        -> workshop.blend (so the next step builds on it)
#   5. "glb": "...glb"       export the scene so the cat's 3D viewer can show it
#   6. "render": "...png"    optional picture of the scene
#   7. "export": {...}       optional copy in another format (fbx, obj, stl, glb, blend)
# Then it writes result.json (what happened, errors, what is in the scene).
# ------------------------------------------------------------
import bpy
import io
import json
import math
import os
import sys
import traceback
import contextlib

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
job = json.load(open(argv[0], encoding='utf-8'))
result = {'ok': True, 'printed': '', 'error': None, 'warnings': []}


def finish():
    with open(job['result'], 'w', encoding='utf-8') as f:
        json.dump(result, f)


def fail(where, err=None):
    result['ok'] = False
    result['stage'] = where
    result['error'] = f"{where}: {err if err else traceback.format_exc(limit=6)}"


def first_op(*names):
    """The first operator that exists (they moved between Blender versions)."""
    for name in names:
        group, op = name.split('.')
        if op in dir(getattr(bpy.ops, group)):
            return getattr(getattr(bpy.ops, group), op)
    raise RuntimeError(f'this Blender has none of: {", ".join(names)}')


def import_file(p):
    ext = os.path.splitext(p)[1].lower()
    ops = bpy.ops
    if ext in ('.glb', '.gltf'):
        ops.import_scene.gltf(filepath=p)
    elif ext == '.fbx':
        ops.import_scene.fbx(filepath=p)
    elif ext == '.obj':
        first_op('wm.obj_import', 'import_scene.obj')(filepath=p)
    elif ext == '.stl':
        first_op('wm.stl_import', 'import_mesh.stl')(filepath=p)
    elif ext == '.ply':
        first_op('wm.ply_import', 'import_mesh.ply')(filepath=p)
    elif ext == '.blend':
        with bpy.data.libraries.load(p, link=False) as (src, dst):
            dst.objects = list(src.objects)
        for ob in dst.objects:
            if ob is not None:
                bpy.context.scene.collection.objects.link(ob)
    else:
        raise ValueError(f'Blender can not import {ext} files here')


def export_file(p, fmt):
    ops = bpy.ops
    if fmt in ('glb', 'gltf'):
        # Each object carries its Blender name (three.js changes spaces in names),
        # so a move in the 3D viewer can find the right object again.
        for ob in bpy.data.objects:
            ob['abc_name'] = ob.name
        ops.export_scene.gltf(filepath=p, export_format='GLB' if fmt == 'glb' else 'GLTF_SEPARATE', export_extras=True)
    elif fmt == 'fbx':
        ops.export_scene.fbx(filepath=p)
    elif fmt == 'obj':
        first_op('wm.obj_export', 'export_scene.obj')(filepath=p)
    elif fmt == 'stl':
        first_op('wm.stl_export', 'export_mesh.stl')(filepath=p)
    elif fmt == 'blend':
        bpy.ops.wm.save_as_mainfile(filepath=p, copy=True)
    else:
        raise ValueError(f'unknown format {fmt}')


def scene_bounds():
    from mathutils import Vector
    pts = []
    for ob in bpy.context.scene.objects:
        if ob.type in ('MESH', 'CURVE', 'SURFACE', 'META', 'FONT'):
            pts += [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    if not pts:
        return Vector((0, 0, 0)), 2.0
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return (lo + hi) / 2, max((hi - lo).length, 0.5)


def render_png(p):
    scene = bpy.context.scene
    cam = scene.camera
    added = []
    if cam is None:  # no camera yet: put one where it sees everything
        center, size = scene_bounds()
        data = bpy.data.cameras.new('ABC preview camera')
        cam = bpy.data.objects.new('ABC preview camera', data)
        scene.collection.objects.link(cam)
        cam.location = center + __import__('mathutils').Vector((size * 1.1, -size * 1.4, size * 0.9))
        cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.camera = cam
        added.append(cam)
    if not any(o.type == 'LIGHT' for o in scene.objects):
        data = bpy.data.lights.new('ABC preview light', 'SUN')
        data.energy = 3
        sun = bpy.data.objects.new('ABC preview light', data)
        sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(30))
        scene.collection.objects.link(sun)
        added.append(sun)
    if scene.world is None:  # a soft grey sky instead of black
        scene.world = bpy.data.worlds.new('ABC preview world')
        scene.world.color = (0.18, 0.18, 0.2)
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    want = job.get('engine') or 'eevee'
    if want == 'cycles':
        scene.render.engine = 'CYCLES'
        scene.cycles.samples = 32
    elif want == 'eevee':
        scene.render.engine = next((e for e in ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE') if e in engines), 'BLENDER_WORKBENCH')
    else:
        scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x, scene.render.resolution_y = 960, 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.filepath = p
    try:
        bpy.ops.render.render(write_still=True)
    except Exception:
        # Eevee needs a working GPU; the plain Workbench look always works.
        scene.render.engine = 'BLENDER_WORKBENCH'
        bpy.ops.render.render(write_still=True)
        result['warnings'].append('Rendered with the simple Workbench look (Eevee could not start).')
    for ob in added:  # the helpers are only for the picture
        bpy.data.objects.remove(ob, do_unlink=True)


def apply_edits(edits):
    """Put objects where you dragged them in the 3D viewer.

    The viewer is "Y up" (glTF), Blender is "Z up". The exporter turns the
    world a quarter turn around X, so we turn each matrix back:
        blender = TO_GLTF⁻¹ · viewer · TO_GLTF
    """
    from mathutils import Matrix
    to_gltf = Matrix.Rotation(-math.pi / 2, 4, 'X')
    back = to_gltf.inverted()
    moved, missing = [], []
    for e in edits:
        ob = bpy.data.objects.get(e.get('name', ''))
        m = e.get('matrix') or []
        if ob is None or len(m) != 16:
            missing.append(e.get('name', '?'))
            continue
        # three.js keeps matrices column by column
        viewer = Matrix([[m[0], m[4], m[8], m[12]], [m[1], m[5], m[9], m[13]],
                         [m[2], m[6], m[10], m[14]], [m[3], m[7], m[11], m[15]]])
        ob.matrix_world = back @ viewer @ to_gltf
        moved.append(ob.name)
    result['moved'] = moved
    if missing:
        result['warnings'].append(f"Not found in Blender: {', '.join(missing)}")


def describe():
    obs = []
    for ob in bpy.context.scene.objects:
        item = {'name': ob.name, 'type': ob.type,
                'location': [round(v, 3) for v in ob.location],
                'size': [round(v, 3) for v in ob.dimensions]}
        if ob.type == 'MESH':
            item['vertices'] = len(ob.data.vertices)
            item['faces'] = len(ob.data.polygons)
            item['materials'] = [m.name for m in ob.data.materials if m]
        obs.append(item)
    result['objects'] = obs[:60]
    result['object_count'] = len(obs)
    result['blender'] = bpy.app.version_string


bpy.context.preferences.filepaths.save_version = 0  # no workshop.blend1 backups

try:
    if job.get('new'):
        bpy.ops.wm.read_factory_settings(use_empty=True)
    if job.get('import'):
        import_file(job['import'])
except Exception:
    fail('import')

if result['ok'] and job.get('edits'):
    try:
        apply_edits(job['edits'])
    except Exception:
        fail('moving objects')

if result['ok'] and job.get('code'):
    out = io.StringIO()
    env = {'__name__': '__main__', 'bpy': bpy, 'math': math}
    try:
        import bmesh, mathutils  # handy for the cat's scripts
        env.update(bmesh=bmesh, mathutils=mathutils, Vector=mathutils.Vector)
    except Exception:
        pass
    try:
        src = open(job['code'], encoding='utf-8').read()
        with contextlib.redirect_stdout(out):
            exec(compile(src, 'cat_script.py', 'exec'), env)
    except Exception:
        fail('your script')
    result['printed'] = out.getvalue()[-6000:]

try:
    if result['ok'] and job.get('blend'):
        bpy.ops.wm.save_as_mainfile(filepath=job['blend'])
    if result['ok'] and job.get('glb'):
        export_file(job['glb'], 'glb')
    if result['ok'] and job.get('render'):
        # Save what we know first: if the graphics driver crashes Blender
        # while it draws, the scene is still saved and the cat can say so.
        result['warnings'].append('The picture could not be drawn (Blender stopped while rendering).')
        describe()
        finish()
        render_png(job['render'])
        result['warnings'].pop(0)
    if result['ok'] and job.get('export'):
        export_file(job['export']['path'], job['export']['format'])
except Exception:
    fail('saving')

try:
    describe()
except Exception:
    pass
finish()
