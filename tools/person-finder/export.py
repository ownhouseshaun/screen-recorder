# export.py <weights> <to.onnx> : one network for any size, half as big on disk (the numbers are kept in 16 bits and used in 32)
import sys, torch, onnx, numpy as np, onnxruntime as ort
from onnx import helper, numpy_helper, TensorProto
from net import Person
m = Person(False); m.load_state_dict(torch.load(sys.argv[1])['ema']); m.eval(); torch.set_num_threads(1)
torch.onnx.export(m, torch.rand(1, 3, 160, 256), sys.argv[2], input_names=['rgb'], output_names=['person'], opset_version=17, dynamo=False, dynamic_axes=dict(rgb={2: 'h', 3: 'w'}, person={2: 'h', 3: 'w'}))
g = onnx.load(sys.argv[2]); keep, cast = [], []
for t in g.graph.initializer:
    a = numpy_helper.to_array(t)
    if a.dtype == np.float32 and a.size > 64: keep.append(numpy_helper.from_array(a.astype(np.float16), t.name + '_h')); cast.append(helper.make_node('Cast', [t.name + '_h'], [t.name], to=TensorProto.FLOAT))
    else: keep.append(t)
del g.graph.initializer[:]; g.graph.initializer.extend(keep); nodes = list(g.graph.node); del g.graph.node[:]; g.graph.node.extend(cast + nodes); onnx.checker.check_model(g); onnx.save(g, sys.argv[2])
o = ort.SessionOptions(); o.log_severity_level = 4; o.intra_op_num_threads = 1; s = ort.InferenceSession(sys.argv[2], o, providers=['CPUExecutionProvider'])
for h, w in ((160, 256), (224, 384)):
    x = torch.rand(1, 3, h, w)
    with torch.no_grad(): d = np.abs(s.run(None, {'rgb': x.numpy()})[0] - m(x).numpy())
    print(f'{w}x{h}: differs at most {d.max():.4f}')
