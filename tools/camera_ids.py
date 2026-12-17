#!/usr/bin/env python
"""Find the two cameras by serial number (or USB port), and record which camera filmed each clip.

macOS gives cameras numbers by their order, so a number can change when a camera is replugged or
another camera (an iPhone, a capture card) appears. A serial number belongs to the camera itself.
Put each camera's ID in so101.env:

    export WRIST_CAM_ID=SN:<serial>    # or port:0x...., if both cameras report the same serial (or none)
    export TOP_CAM_ID=SN:<serial>

record_ui.py and eval_ui.py then open the cameras with those IDs, whatever numbers they have, and
save both IDs with every saved clip in camera_ids.csv inside the dataset folder.

    python tools/camera_ids.py                      # list cameras: number, name, serial, USB port
    python tools/camera_ids.py --check              # one frame per slot: check_wrist.jpg, check_top.jpg
    python tools/camera_ids.py --cameras "$CAMERAS" # $CAMERAS with the current numbers, for lerobot-* commands
    python tools/camera_ids.py --selftest           # automated check, no cameras

Needs macOS and, once, in the lerobot environment: pip install pyobjc-framework-AVFoundation
"""

import os
import plistlib
import re
import subprocess
import sys
import tempfile
from pathlib import Path

FILE = "camera_ids.csv"
SLOTS = ("wrist", "top")
ENV = {"wrist": "WRIST_CAM_ID", "top": "TOP_CAM_ID"}


class CameraIdError(RuntimeError):
    pass


def usb_devices(plist=None):
    """USB devices from the IOUSB registry: {location ID: {serial, name, vid, pid}}."""
    if plist is None:
        try:
            plist = subprocess.run(["ioreg", "-p", "IOUSB", "-l", "-w0", "-a"], capture_output=True, check=True).stdout
        except FileNotFoundError:
            raise CameraIdError("Finding cameras by ID works on macOS only (it reads the USB registry with ioreg)")
    found = {}

    def walk(node):
        if isinstance(node, list):
            for n in node:
                walk(n)
            return
        if not isinstance(node, dict):
            return
        if "locationID" in node:
            found[int(node["locationID"])] = {
                "serial": str(node.get("USB Serial Number") or node.get("kUSBSerialNumberString") or "").strip(),
                "name": str(node.get("USB Product Name") or node.get("kUSBProductString") or ""),
                "vid": node.get("idVendor"), "pid": node.get("idProduct")}
        walk(node.get("IORegistryEntryChildren", []))

    walk(plistlib.loads(plist))
    return found


def opencv_sorts(version=None):
    """OpenCV 4.7 and later number macOS cameras in order of their AVFoundation unique ID."""
    if version is None:
        import cv2
        version = cv2.__version__
    return tuple(int(x) for x in re.findall(r"\d+", version)[:2]) >= (4, 7)


def video_devices():
    """[(unique ID, name)] of AVFoundation cameras, in the order OpenCV numbers them."""
    try:
        import AVFoundation as AV
    except ImportError:
        raise CameraIdError("Finding cameras by ID needs macOS and: pip install pyobjc-framework-AVFoundation")
    devices = [*(AV.AVCaptureDevice.devicesWithMediaType_(AV.AVMediaTypeVideo) or []),
               *(AV.AVCaptureDevice.devicesWithMediaType_(AV.AVMediaTypeMuxed) or [])]  # the same list OpenCV uses
    found = [(str(d.uniqueID()), str(d.localizedName())) for d in devices]
    return sorted(found, key=lambda d: d[0]) if opencv_sorts() else found


def location_of(unique_id):
    """A USB camera's unique ID is 0x + location ID (8 hex) + vendor ID (4) + product ID (4)."""
    m = re.fullmatch(r"0x([0-9a-fA-F]{8})([0-9a-fA-F]{4})([0-9a-fA-F]{4})", unique_id)
    return (int(m[1], 16), int(m[2], 16), int(m[3], 16)) if m else None


def cameras(usb=None, video=None):
    """Every camera OpenCV can open: [{index, name, uid, port, serial}]."""
    usb = usb_devices() if usb is None else usb
    video = video_devices() if video is None else video
    out = []
    for index, (uid, name) in enumerate(video):
        loc = location_of(uid)
        dev = usb.get(loc[0]) if loc else None
        if dev and dev["vid"] not in (None, loc[1]):
            dev = None  # something else sits at that location
        out.append({"index": index, "name": name, "uid": uid,
                    "port": f"port:0x{loc[0]:08x}" if dev else None,
                    "serial": f"SN:{dev['serial']}" if dev and dev["serial"] else None})
    return out


def find(cam_id, cams):
    """The camera number of `cam_id` (SN:..., port:0x... or uid:...)."""
    kind = cam_id.split(":", 1)[0]
    key = {"sn": "serial", "port": "port", "uid": "uid"}.get(kind.lower())
    if not key:
        raise CameraIdError(f"{cam_id!r}: a camera ID starts with SN:, port: or uid:")
    value = cam_id.split(":", 1)[1] if key == "uid" else cam_id
    hits = [c for c in cams if (c[key] or "").lower() == value.lower()]
    if not hits:
        raise CameraIdError(f"No camera with ID {cam_id} is connected. Run `python tools/camera_ids.py` to list them.")
    if len(hits) > 1:
        ports = ", ".join(c["port"] or c["uid"] for c in hits)
        raise CameraIdError(f"{len(hits)} cameras report {cam_id}, so it can't tell them apart. "
                            f"Use their port IDs instead ({ports}) and keep each camera in its own port.")
    return hits[0]["index"]


def wanted(env=None):
    """The camera IDs set in the environment: {slot: ID}."""
    env = os.environ if env is None else env
    return {slot: env[name].strip() for slot, name in ENV.items() if env.get(name, "").strip()}


def with_numbers(spec, numbers):
    """Rewrite a --robot.cameras value so each slot opens camera `numbers[slot]`."""
    for slot, index in numbers.items():
        spec, n = re.subn(rf"(\b{slot}\s*:\s*\{{[^}}]*?\bindex_or_path\s*:\s*)[^,}}\s]+", rf"\g<1>{index}", spec)
        if not n:
            raise CameraIdError(f"--robot.cameras has no `{slot}` camera with index_or_path to set")
    return spec


def bind(argv, env=None, cams=None):
    """Point --robot.cameras in argv at the cameras with the IDs from the environment.

    Returns {slot: ID} for camera_ids.csv; empty (and argv unchanged) if no IDs are set."""
    ids = wanted(env)
    at = next((i for i, a in enumerate(argv) if a.startswith("--robot.cameras=")), None)
    if not ids or at is None:
        return {}
    cams = cameras() if cams is None else cams
    numbers = {slot: find(cam_id, cams) for slot, cam_id in ids.items()}
    if len(set(numbers.values())) < len(numbers):
        raise CameraIdError(f"Two slots point at the same camera: {ids}")
    argv[at] = "--robot.cameras=" + with_numbers(argv[at].split("=", 1)[1], numbers)
    print("Cameras by ID: " + "; ".join(f"{slot} = {ids[slot]} (camera {numbers[slot]})" for slot in ids), file=sys.stderr)
    return ids


def write_row(folder, episode, ids):
    """Add one saved clip's camera IDs to camera_ids.csv."""
    path = Path(folder) / FILE
    with path.open("a") as f:
        if f.tell() == 0:
            f.write("episode_index," + ",".join(f"{s}_camera" for s in SLOTS) + "\n")
        f.write(f"{episode}," + ",".join(ids.get(s, "") for s in SLOTS) + "\n")


def trim(folder, saved):
    """Drop rows for clips that were never saved (e.g. Ctrl+C during a save)."""
    path = Path(folder) / FILE
    if path.exists():
        lines = path.read_text().splitlines()
        path.write_text("\n".join([lines[0], *[r for r in lines[1:] if int(r.split(",")[0]) < saved]]) + "\n")


def check(env=None):
    """Save one frame from each slot's camera, to confirm the wrist one shows the gripper."""
    import cv2
    cams = cameras()
    for slot, cam_id in wanted(env).items():
        index = find(cam_id, cams)
        cap = cv2.VideoCapture(index, cv2.CAP_AVFOUNDATION)
        frame = None
        for _ in range(15):  # the first frames are often dark
            ok, frame = cap.read()
        cap.release()
        if frame is None:
            raise CameraIdError(f"{slot}: camera {index} ({cam_id}) sent no picture")
        cv2.imwrite(f"check_{slot}.jpg", frame)
        print(f"check_{slot}.jpg: {slot} = {cam_id} (camera {index})")


def selftest():
    usb = usb_devices(plistlib.dumps({"IORegistryEntryChildren": [{
        "USB Product Name": "USB hub", "locationID": 0x01100000, "idVendor": 0x05E3, "idProduct": 0x0610,
        "IORegistryEntryChildren": [
            {"USB Product Name": "Innomaker-U20CAM", "USB Serial Number": "W1", "locationID": 0x01110000,
             "idVendor": 0x0C45, "idProduct": 0x636B},
            {"USB Product Name": "Innomaker-U20CAM", "USB Serial Number": "T1", "locationID": 0x01120000,
             "idVendor": 0x0C45, "idProduct": 0x636B},
            {"USB Product Name": "Twin", "USB Serial Number": "SAME", "locationID": 0x01130000,
             "idVendor": 0x0C45, "idProduct": 0x636B},
            {"USB Product Name": "Twin", "USB Serial Number": "SAME", "locationID": 0x01140000,
             "idVendor": 0x0C45, "idProduct": 0x636B}]}]}))
    assert usb[0x01110000]["serial"] == "W1" and usb[0x01100000]["serial"] == ""
    assert opencv_sorts("4.10.0") and opencv_sorts("4.7.0") and not opencv_sorts("4.6.0")
    assert location_of("0x011200000c45636b") == (0x01120000, 0x0C45, 0x636B)
    assert location_of("47B4B64B70674B9CAD2BAE273A71F4B5") is None  # the Mac's own camera
    video = [("0x011200000c45636b", "Innomaker-U20CAM"), ("47B4B64B70674B9CAD2BAE273A71F4B5", "FaceTime HD Camera"),
             ("0x011100000c45636b", "Innomaker-U20CAM")]
    cams = cameras(usb, video)
    assert [(c["index"], c["serial"], c["port"]) for c in cams] == [
        (0, "SN:T1", "port:0x01120000"), (1, None, None), (2, "SN:W1", "port:0x01110000")]
    assert find("SN:W1", cams) == 2 and find("sn:T1", cams) == 0
    assert find("port:0x01120000", cams) == 0 and find("uid:47B4B64B70674B9CAD2BAE273A71F4B5", cams) == 1
    for bad, words in (("SN:NOPE", "No camera"), ("W1", "starts with")):
        try:
            find(bad, cams)
            raise AssertionError(bad)
        except CameraIdError as e:
            assert words in str(e)
    twins = cameras(usb, [("0x011300000c45636b", "Twin"), ("0x011400000c45636b", "Twin")])
    try:
        find("SN:SAME", twins)
        raise AssertionError("two cameras with one serial must stop")
    except CameraIdError as e:
        assert "port:0x01130000, port:0x01140000" in str(e)
    assert find("port:0x01140000", twins) == 1

    spec = ("{ wrist: {type: opencv, index_or_path: 0, width: 640, height: 480, fps: 30}, "
            "top: {type: opencv, index_or_path: 1, width: 640, height: 480, fps: 30}}")
    argv = ["record_ui.py", "--robot.type=so101_follower", f"--robot.cameras={spec}", "--dataset.repo_id=me/x"]
    env = {"WRIST_CAM_ID": "SN:W1", "TOP_CAM_ID": "SN:T1"}
    assert bind(argv, env, cams) == {"wrist": "SN:W1", "top": "SN:T1"}
    assert argv[2] == ("--robot.cameras={ wrist: {type: opencv, index_or_path: 2, width: 640, height: 480, fps: 30}, "
                       "top: {type: opencv, index_or_path: 0, width: 640, height: 480, fps: 30}}")
    assert argv[3] == "--dataset.repo_id=me/x"
    unset = ["x", f"--robot.cameras={spec}"]
    assert bind(unset, {}, cams) == {} and unset[1] == f"--robot.cameras={spec}"  # no IDs: nothing changes
    try:
        bind(["x", f"--robot.cameras={spec}"], {"WRIST_CAM_ID": "SN:W1", "TOP_CAM_ID": "port:0x01110000"}, cams)
        raise AssertionError("both slots on one camera must stop")
    except CameraIdError as e:
        assert "same camera" in str(e)

    tmp = Path(tempfile.mkdtemp())
    write_row(tmp, 0, {"wrist": "SN:W1", "top": "SN:T1"})
    write_row(tmp, 1, {"wrist": "SN:W1", "top": "SN:T1"})
    write_row(tmp, 2, {"wrist": "SN:W1"})
    trim(tmp, 2)  # clip 2's save was cut off
    assert (tmp / FILE).read_text() == "episode_index,wrist_camera,top_camera\n0,SN:W1,SN:T1\n1,SN:W1,SN:T1\n"
    trim(tmp / "missing", 0)
    print("selftest OK")


def main():
    args = sys.argv[1:]
    try:
        if args == ["--selftest"]:
            return selftest()
        if args == ["--check"]:
            return check()
        if len(args) == 2 and args[0] == "--cameras":
            argv = [f"--robot.cameras={args[1]}"]
            bind(argv)
            return print(argv[0].split("=", 1)[1])
        if args:
            sys.exit(__doc__)
        for c in cameras():
            print(f"camera {c['index']}: {c['name']}  {c['serial'] or 'no serial'}  {c['port'] or 'uid:' + c['uid']}")
    except CameraIdError as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
