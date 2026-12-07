import json
src = open('page_src.html').read()
import base64
ff=''
for w,f in [(500,'Medium'),(700,'Bold'),(800,'ExtraBold')]:
    data=base64.b64encode(open('fonts/inter-%s.woff'%f,'rb').read()).decode()
    ff+="@font-face{font-family:InterEmbed;font-weight:%d;font-style:normal;src:url(data:font/woff;base64,%s) format('woff');}\n"%(w,data)
src=src.replace('/*FONTS*/', ff)
open('../apps-script/Page.html','w').write(src.replace('/*DATA_LOADER*/', 'render(<?!= dataJson ?>);'))
loader = """</script>
<!-- Paste your web app address and secret below. Keep &format=js on the end. -->
<script src="PASTE_WEB_APP_URL_HERE?key=PASTE_SECRET_HERE&format=js"
  onerror="document.getElementById('grid').innerHTML='<div class=free>Calendar unavailable</div>'"></script>
<script>"""
open('../seeedash/calendar-upload.html','w').write(src.replace('/*DATA_LOADER*/', loader))
# Meal plan upload pages: this week and next week
msrc = open('meals_src.html').read().replace('/*FONTS*/', ff)
for name, week in (('this-week', 'this'), ('next-week', 'next')):
    mloader = """</script>
<!-- Paste your web app address and secret below. Keep &view=meals&week=%s&format=js on the end. -->
<script src="PASTE_WEB_APP_URL_HERE?key=PASTE_SECRET_HERE&view=meals&week=%s&format=js"
  onerror="document.getElementById('box').innerHTML='<div class=err>Meal plan unavailable</div>'"></script>
<script>""" % (week, week)
    open('../seeedash/meals-%s-upload.html' % name,'w').write(msrc.replace('/*DATA_LOADER*/', mloader))
