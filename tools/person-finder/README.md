# The network that finds the person in front of a camera

`src/renderer/cutout/person.onnx` says for every point of a picture how much of it is the person. It is small (1.4 million numbers, 2.9 MB) and takes about 25 ms for a live picture and
55 ms for one of a finished video, on one processor core. It was made for this app because the ready-made small ones cut off hands beside the body, took pieces of a couch for a part of
somebody, and followed the grain of a webcam; the good ones need more than a second for a picture.

It learned from a good, slow one: [BiRefNet lite](https://github.com/ZhengPeng7/BiRefNet) (MIT) marked the person in 7,300 photos with hands in them and in 2,500 pieces of those close to hands
and arms. The photos, and 3,500 of rooms without people, are from [Open Images](https://storage.googleapis.com/openimages/web/index.html) (validation and test; CC BY 2.0 by their
photographers). While learning it sees them the way a webcam shows somebody: from close by, in dim light, grainy, out of focus, with hands smeared by moving fast, and in front of other rooms.
It began as [MobileNetV4](https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k) of timm (Apache 2.0). None of the photos is in the app or in this repository.

1. `pick.py` chooses the photos from the lists of Open Images (`test-annotations-bbox.csv` and so on, in `oi/`); fetch them into `oi/raw/`.
2. `teacher.py` lets BiRefNet mark them (`models/birefnet512-fp16.onnx`, of `studioludens/birefnet-lite-512`; about an hour).
3. `learn.py big 14000 16` learns (about two hours on four cores with AMX), with the pictures `data.py` makes.
4. `export.py big.pt person.onnx` writes it down for the app.
