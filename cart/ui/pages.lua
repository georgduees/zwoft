-- built-in pages: settings (generated
-- from every registered ui.cfg def)
-- include after plugins so plugin
-- settings come first
ui.use{
 cfg={{"theme","THEME",7,0,1,1,0,{"DARK","LIGHT"},"sun"}},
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
   -- 9 rows fit: scroll with the selection
   local o=mid(0,s.m.s-9,#ui.cfg-8)
   for i=o+1,min(#ui.cfg+1,o+9) do
    local d=ui.cfg[i]
    local f=s.m.s==i
    local y=15+(i-o-1)*11
    if d then
     M.row(3,y,122,10,f,d[9],d[2],"< "..ui.lbl(d[1]).." >",f and ACC or SUB2)
    else
     M.row(3,y,122,10,f,nil,"RESET DATA",nil,nil,RED)
    end
   end
  end}}}
