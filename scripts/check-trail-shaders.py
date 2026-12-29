# filename: scripts/check-trail-shaders.py
# Optional Linux regression: compile/link the three creek water shaders with
# Mesa's GLES compiler in a surfaceless software context (no live site or GPU).
# Usage from the repository root: python3 scripts/check-trail-shaders.py js/whispering-trail.js
import ctypes as C, os, re, sys
os.environ['EGL_PLATFORM']='surfaceless'
os.environ['LIBGL_ALWAYS_SOFTWARE']='1'
E=C.CDLL('libEGL.so.1'); G=C.CDLL('libGLESv2.so.2')
P=C.c_void_p; I=C.c_int; U=C.c_uint
def bind(lib,name,rest,*args):
    f=getattr(lib,name); f.restype=rest; f.argtypes=args; return f
display=bind(E,'eglGetDisplay',P,P)(None)
major=I();minor=I()
assert bind(E,'eglInitialize',U,P,C.POINTER(I),C.POINTER(I))(display,C.byref(major),C.byref(minor)), 'eglInitialize'
assert bind(E,'eglBindAPI',U,U)(0x30A0)
attrib=(I*9)(0x3033,1,0x3040,0x40,0x3024,8,0x3023,8,0x3038)
cfg=P();num=I()
assert bind(E,'eglChooseConfig',U,P,C.POINTER(I),C.POINTER(P),I,C.POINTER(I))(display,attrib,C.byref(cfg),1,C.byref(num)) and num.value
surface=bind(E,'eglCreatePbufferSurface',P,P,P,C.POINTER(I))(display,cfg,(I*5)(0x3057,1,0x3056,1,0x3038))
ctx=bind(E,'eglCreateContext',P,P,P,P,C.POINTER(I))(display,cfg,None,(I*3)(0x3098,3,0x3038))
assert ctx and bind(E,'eglMakeCurrent',U,P,P,P,P)(display,surface,surface,ctx)
print('GL:',bind(G,'glGetString',C.c_char_p,U)(0x1F02).decode())
src=open(sys.argv[1]).read()
def template(name):
    s=re.search(r'const '+name+r' = `([\s\S]*?)`;',src).group(1)
    return re.sub(r'\$\{(\w+)\}',lambda m:template(m.group(1)),s)
def compile_shader(stage,code):
    shader=bind(G,'glCreateShader',U,U)(stage)
    ss=C.c_char_p(code.encode())
    bind(G,'glShaderSource',None,U,I,C.POINTER(C.c_char_p),C.POINTER(I))(shader,1,C.byref(ss),None)
    bind(G,'glCompileShader',None,U)(shader)
    ok=I()
    bind(G,'glGetShaderiv',None,U,U,C.POINTER(I))(shader,0x8B81,C.byref(ok))
    buf=C.create_string_buffer(65536)
    bind(G,'glGetShaderInfoLog',None,U,I,C.POINTER(I),P)(shader,len(buf),None,buf)
    return shader,bool(ok.value),buf.value.decode()
vert_prefix='#version 300 es\nprecision highp float;\n#define varying out\nin vec3 position; in vec2 uv; uniform mat4 modelMatrix,viewMatrix,projectionMatrix;\n'
frag_prefix='#version 300 es\nprecision highp float;\n#define varying in\nout vec4 outputColor;\n#define gl_FragColor outputColor\nuniform vec3 cameraPosition;\n'
v,ok,log=compile_shader(0x8B31,vert_prefix+template('WATER_VERT'))
assert ok,log
failed=0
for name in ['POOL_FRAG','RIBBON_FRAG','FALL_FRAG']:
    f,ok,log=compile_shader(0x8B30,frag_prefix+template(name))
    if not ok:
        print(name,'COMPILE FAIL:',log);failed+=1;continue
    pr=bind(G,'glCreateProgram',U)()
    for shader in (v,f): bind(G,'glAttachShader',None,U,U)(pr,shader)
    bind(G,'glLinkProgram',None,U)(pr)
    status=I();bind(G,'glGetProgramiv',None,U,U,C.POINTER(I))(pr,0x8B82,C.byref(status))
    print(name,'COMPILE/LINK PASS' if status.value else 'LINK FAIL')
    failed+=not status.value
sys.exit(bool(failed))
