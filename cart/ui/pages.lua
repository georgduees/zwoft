-- built-in pages: settings (generated
-- from every registered ui.cfg def)
-- include after plugins so plugin
-- settings come first
ui.use{
 cfg={{"theme","THEME",7,0,1,1,0,{"DARK","LIGHT"},"sun","DISPLAY"}},
 p={settings={
  init=function(s) s.m=ui.menu(#ui.cfg+1) end,
  update=function(s)
   ui.nav(s.m)
   local d=ui.cfg[s.m.s]
   if d then
    local v=ui.get(d[1])
    if btnp(0) then ui.set(d[1],max(d[4],v-d[6])) end
    if btnp(1) then ui.set(d[1],min(d[5],v+d[6])) end
   elseif btnp(5) then
    for k=0,63 do dset(k,0) end
   end
   if btnp(4) then ui.back() end
  end,
  draw=function(s)
   T.screen("SETTINGS",1,"O BACK")
   -- rows: a heading where the group (def field
   -- 10) changes, the settings, reset; 9 fit and
   -- scroll with the selection
   local r,g,at={}
   for i,d in ipairs(ui.cfg) do
    if d[10] and d[10]!=g then g=d[10] add(r,g) end
    add(r,i) if s.m.s==i then at=#r end
   end
   add(r,#ui.cfg+1)
   local o=mid(0,(at or #r)-9,#r-9)
   for k=o+1,min(#r,o+9) do
    local i,y=r[k],15+(k-o-1)*11
    local d,f=ui.cfg[i],s.m.s==i
    if type(i)=="string" then
     A.text(i,5,y+3,ACC)
    elseif d then
     M.row(3,y,122,10,f,d[9],d[2],"< "..ui.lbl(d[1]).." >",f and ACC or SUB2)
    else
     M.row(3,y,122,10,f,nil,"RESET DATA",nil,nil,RED)
    end
   end
  end}}}
