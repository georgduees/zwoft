-- organisms: molecules grouped into
-- self-contained ui sections
function O.header(t,back)
 rectfill(0,0,127,11,CARD) line(0,11,127,11,SEL)
 if back then A.icon("back",2,2) end
 A.text(t,64,3,TXT,1)
end
-- avatar + name + tag + progress
function O.topbar(name,tag,p)
 rectfill(0,0,127,12,CARD) line(0,12,127,12,SEL)
 A.dot(7,6,4,ACC,TXT)
 A.text(name,15,4)
 A.text(tag,70,4,ACC)
 A.bar(84,5,40,p)
end
-- items: {{label,icon},...}
function O.tabbar(items,sel)
 rectfill(0,110,127,127,CARD) line(0,110,127,110,SEL)
 for i,t in ipairs(items) do
  M.tab(t[1],t[2],(i-1)*32,i==sel)
 end
end
-- vertical list; fn draws one row
function O.list(items,m,x,y,w,h,gap,fn)
 for i,it in ipairs(items) do
  fn(it,x,y+(i-1)*(h+gap),w,h,m.s==i,i)
 end
end
-- stack of buttons
function O.buttons(l,m,x,y,w,h,gap)
 for i,s in ipairs(l) do
  M.button(s,x,y+(i-1)*(h+gap),w,h,m.s==i)
 end
end
