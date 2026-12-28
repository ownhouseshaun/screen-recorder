person, with Robust Video Matting

A program of its own that finds the person in every picture of a video. Screen Snap starts it when somebody wants another background behind them. It reads pictures and writes
outlines, and does nothing else: no files, no internet.

It is under the GNU General Public License, version 3: see LICENSE.txt. Its source code, and everything else it was made of:
https://github.com/ownhouseshaun/screen-recorder/releases/tag/person-1

rvm_mobilenetv3_fp32.onnx   Robust Video Matting by Shanchuan Lin, Linjie Yang, Imran Saleemi and Soumyadip Sengupta, unchanged (GPL 3)
                            https://github.com/PeterL1n/RobustVideoMatting
onnxruntime                 ONNX Runtime 1.32.0 by Microsoft, unchanged (MIT, see ONNXRUNTIME.txt), https://github.com/microsoft/onnxruntime
msvcp140, vcruntime140      the C++ runtime of Microsoft Visual Studio, unchanged (only on Windows)
