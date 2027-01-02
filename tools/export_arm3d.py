"""Builds docs/arm3d/arm.json, the 3D arm on the project page, from the printed part files.

Run: Blender -b --python tools/export_arm3d.py -- <folder with the SO-101 STL files> <so101_new_calib.urdf> <out.json>
Shapes: the SO-101 STL files (TheRobotStudio, Apache-2.0). Positions: the official URDF. Servos are plain boxes at
the STS3215's real size. Output: every part in home-pose coordinates (mm), plus each joint's origin and axis.
"""
import base64, json, math, sys
import xml.etree.ElementTree as ET
from pathlib import Path
import bpy
from mathutils import Euler, Matrix, Vector

stl_dir, urdf, out = map(Path, sys.argv[sys.argv.index("--") + 1:])
PARTS = {  # mesh in the URDF: (STL file, name, triangles to keep)
    "base_so101_v2": ("Base_SO101", "Base", 2600),
    "base_motor_holder_so101_v1": ("Base_motor_holder_SO101", "Base motor holder", 1600),
    "waveshare_mounting_plate_so101_v2": ("WaveShare_Mounting_Plate_SO101", "Controller mount", 700),
    "motor_holder_so101_base_v1": ("Motor_holder_SO101_Base", "Shoulder motor holder", 1400),
    "rotation_pitch_so101_v1": ("Rotation_Pitch_SO101", "Shoulder", 1800),
    "upper_arm_so101_v1": ("Upper_arm_SO101", "Upper arm", 2200),
    "under_arm_so101_v1": ("Under_arm_SO101", "Forearm", 2400),
    "motor_holder_so101_wrist_v1": ("Motor_holder_SO101_Wrist", "Wrist motor holder", 1500),
    "wrist_roll_pitch_so101_v2": ("Wrist_Roll_Pitch_SO101", "Wrist", 2600),
    # The printed camera mount replaces the standard fixed jaw and shares its coordinates.
    "wrist_roll_follower_so101_v1": ("Wrist_Cam_Mount_32x32_UVC_Module_SO101", "Fixed jaw and camera mount", 4200),
    "moving_jaw_so101_v1": ("Moving_Jaw_SO101", "Moving jaw", 2400),
}
CHAIN = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]
MOTOR = {"base_link": "shoulder_pan", "shoulder_link": "shoulder_lift", "upper_arm_link": "elbow_flex",
         "lower_arm_link": "wrist_flex", "wrist_link": "wrist_roll", "gripper_link": "gripper"}

nums = lambda el, key: [float(x) for x in el.get(key).split()]
frame = lambda el: Matrix.Translation(Vector(nums(el, "xyz")) * 1000) @ Euler(nums(el, "rpy")).to_matrix().to_4x4()
robot = ET.parse(urdf).getroot()
joint = {j.get("name"): j for j in robot.findall("joint")}
world, link_no, joints = {"base_link": Matrix()}, {"base_link": 0}, []
for i, name in enumerate(CHAIN):
    j = joint[name]
    child = j.find("child").get("link")
    world[child], link_no[child] = world[j.find("parent").get("link")] @ frame(j.find("origin")), i + 1
    joints.append({"name": name, "at": [round(x, 2) for x in world[child].translation],
                   "axis": [round(x, 4) for x in world[child].to_3x3() @ Vector(nums(j.find("axis"), "xyz"))]})

bpy.ops.wm.read_factory_settings(use_empty=True)
blob, parts = bytearray(), []


def add(ob, matrix, name, link, material):
    me = ob.data
    me.transform(matrix)
    me.update()
    me.calc_loop_triangles()
    # Smooth normals within 35 degrees, split at harder edges.
    me.set_sharp_from_angle(angle=math.radians(35))
    seen, pos, nor, idx = {}, [], [], []
    for t in me.loop_triangles:
        for loop in t.loops:
            p = tuple(round(c * 40) for c in me.vertices[me.loops[loop].vertex_index].co)
            n = tuple(round(c * 127) for c in me.corner_normals[loop].vector)
            if (p, n) not in seen:
                seen[p, n] = len(pos)
                pos.append(p); nor.append(n)
            idx.append(seen[p, n])
    assert len(pos) < 65536, name
    start = len(blob)
    for p in pos: blob.extend(b"".join(c.to_bytes(2, "little", signed=True) for c in p))
    for n in nor: blob.extend(b"".join(c.to_bytes(1, "little", signed=True) for c in n))
    if len(blob) % 2: blob.append(0)
    for i in idx: blob.extend(i.to_bytes(2, "little"))
    if len(blob) % 2: blob.append(0)
    box = [min(p[a] for p in pos) / 40 for a in range(3)] + [max(p[a] for p in pos) / 40 for a in range(3)]
    parts.append({"n": name, "l": link, "m": material, "v": len(pos), "f": len(idx) // 3, "o": start, "b": [round(x, 1) for x in box]})
    print("PART", name, link, len(pos), len(idx) // 3, parts[-1]["b"])


def load(file, keep):
    bpy.ops.wm.stl_import(filepath=str(file))
    ob = bpy.context.object
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.01); bpy.ops.object.mode_set(mode="OBJECT")
    mod = ob.modifiers.new("fewer", "DECIMATE")
    mod.ratio = min(1, keep / len(ob.data.polygons))
    bpy.ops.object.modifier_apply(modifier="fewer")
    return ob


for el in robot.findall("link"):
    link = el.get("name")
    for v in el.findall("visual"):
        mesh, at = Path(v.find("geometry/mesh").get("filename")).stem, world.get(link, Matrix()) @ frame(v.find("origin"))
        if mesh in PARTS:
            file, name, keep = PARTS[mesh]
            add(load(next(stl_dir.rglob(f"{file}.stl")), keep), at, name, link_no[link], "print")
        else:  # STS3215: 45.2 x 24.7 x 35 mm, output disc 12.5 mm from the middle
            bpy.ops.mesh.primitive_cube_add(size=1)
            add(bpy.context.object, at @ Matrix.Diagonal((45.2, 24.7, 32, 1)), f"Servo, {MOTOR[link]}", link_no[link], "servo")
            bpy.ops.mesh.primitive_cylinder_add(radius=10, depth=36.4, vertices=40)
            add(bpy.context.object, at @ Matrix.Translation((12.5, 0, 0)), f"Servo disc, {MOTOR[link]}", link_no[link], "disc")

out.write_text(json.dumps({"parts": parts, "joints": joints, "bin": base64.b64encode(blob).decode()}))
print("WROTE", out, out.stat().st_size, sum(p["f"] for p in parts), "triangles", joints)
