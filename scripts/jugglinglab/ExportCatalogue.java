// Build-time adapter for Juggling Lab 1.7.8. The browser consumes only motion data.
// Juggling Lab and its contributed catalogue retain their upstream license/credits.
import org.jugglinglab.jml.*;
import org.jugglinglab.layout.*;
import org.jugglinglab.util.Coordinate;
import java.io.ByteArrayOutputStream;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.GZIPOutputStream;

public class ExportCatalogue {
 static String quote(String s) {
  if(s==null)return "null";
  var b=new StringBuilder("\"");
  for(char c:s.toCharArray()) switch(c) {
   case '\\':b.append("\\\\");break;case '"':b.append("\\\"");break;
   case '\n':b.append("\\n");break;case '\r':b.append("\\r");break;case '\t':b.append("\\t");break;
   default:if(c<32)b.append(String.format("\\u%04x",(int)c));else b.append(c);
  }
  return b.append('"').toString();
 }
 static String num(double d) { if(!Double.isFinite(d))throw new IllegalArgumentException("Non-finite coordinate");return Double.toString(Math.rint(d*1e9)/1e9); }
 static void coord(StringBuilder b,Coordinate c) { b.append(num(-c.getX()/100)).append(',').append(num(c.getZ()/100)).append(',').append(num(c.getY()/100)); }
 // Clip id = SHA-256("<file>|<display name>")[:16], with "#<n>" appended for the n-th (n>1)
 // animatable line of the same name in a file. Keyed on the name rather than the row so that
 // upstream reflowing description lines cannot shift ids (or move one onto another pattern).
 // The "|" separator keeps these keys disjoint from the old "<file>:<row>" ids.
 static String id(String file,String name,int occurrence)throws Exception {return sha((file+"|"+name+(occurrence>1?"#"+occurrence:"")).getBytes(StandardCharsets.UTF_8)).substring(0,16);}
 static String sha(byte[] bytes)throws Exception {return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}

 // What the last bakes made, so that a pattern which has not changed is not baked again: a line each of
 // clip id, fingerprint of all that went in, fingerprint of the clip file, and the end of its catalogue entry.
 // Losing this file costs nothing but one full bake.
 static final Path CACHE=Path.of("node_modules/.cache/jugglinglab-bake.tsv");
 record Baked(String input,String clip,String entry){}
 static Map<String,Baked> readCache()throws Exception {
  var cache=new TreeMap<String,Baked>();if(!Files.exists(CACHE))return cache;
  for(String line:Files.readAllLines(CACHE)){var f=line.split("\t",4);if(f.length==4)cache.put(f[0],new Baked(f[1],f[2],f[3]));}
  return cache;
 }
 /** Never fails a bake: at worst some patterns are baked again next time. Each bake running at once writes a file of its own first. */
 static void writeCache(Map<String,Baked> cache) {
  try {
  var b=new StringBuilder();cache.forEach((id,c)->b.append(id).append('\t').append(c.input()).append('\t').append(c.clip()).append('\t').append(c.entry()).append('\n'));
  Files.createDirectories(CACHE.getParent());Path part=CACHE.resolveSibling(CACHE.getFileName()+"."+ProcessHandle.current().pid()+".part");
  Files.writeString(part,b);
  try{Files.move(part,CACHE,StandardCopyOption.REPLACE_EXISTING);}finally{Files.deleteIfExists(part);}
  }catch(java.io.IOException e){System.err.println("The bake cache was not saved: "+e);}
 }
 /** This program and Juggling Lab, since a change to either can change every clip. */
 static String engine()throws Exception {
  Path jar=Path.of(JmlPattern.class.getProtectionDomain().getCodeSource().getLocation().toURI());
  try(var self=ExportCatalogue.class.getResourceAsStream("ExportCatalogue.class")){return sha(self.readAllBytes())+sha(Files.readAllBytes(jar));}
 }
 static String fingerprint(String engine,JmlPatternList list,JmlPatternList.PatternRecord rec)throws Exception {
  var b=new StringBuilder(engine);
  for(String part:new String[]{list.getLoadingJmlVersion(),rec.getDisplay(),rec.getNotation(),rec.getAnimprefs(),rec.getAnim(),rec.getInfo(),String.valueOf(rec.getTags())})b.append('\u0000').append(part);
  b.append('\u0000');if(rec.getPatnode()!=null)rec.getPatnode().writeNode(b,0);
  return sha(b.toString().getBytes(StandardCharsets.UTF_8));
 }
 static String export(JmlPattern p, String prefs) throws Exception {
  var layout=p.getLayout();double start=p.getLoopStartTime(),end=p.getLoopEndTime(),duration=end-start;
  if(!(duration>0&&duration<3600))throw new IllegalArgumentException("Invalid loop duration: "+duration);
  var times=new TreeSet<Double>();times.add(start);times.add(end);
  // Samples a second, 120 unless a line's animprefs ask for fewer with rate=40, to keep the
  // download small for a hundred people. The app draws straight lines between samples.
  var asked=java.util.regex.Pattern.compile("rate=(\\d+)").matcher(prefs);int rate=asked.find()?Integer.parseInt(asked.group(1)):120;
  for(int i=1;i<Math.ceil(duration*rate);i++)times.add(start+i/(double)rate);
  for(var links:layout.getPathLinks())for(var l:links)for(double t:new double[]{l.getStartEvent().getT(),l.getEndEvent().getT()})if(t>start&&t<end)times.add(t);
  var ts=new ArrayList<Double>();for(double t:times)if(ts.isEmpty()||t-ts.getLast()>1e-8)ts.add(t);else if(t==end)ts.set(ts.size()-1,t);
  var b=new StringBuilder("{\"version\":1,\"duration\":").append(num(duration)).append(",\"times\":[");
  for(int i=0;i<ts.size();i++){if(i>0)b.append(',');b.append(num(ts.get(i)-start));} b.append("],\"nextPaths\":[");
  for(int i=1;i<=p.getNumberOfPaths();i++){if(i>1)b.append(',');b.append(p.getPathPermutation()==null?i-1:p.getPathPermutation().map(i,-1)-1);}b.append("],\"jugglers\":[");
  var c=new Coordinate();
  for(int j=1;j<=p.getNumberOfJugglers();j++){
   if(j>1)b.append(',');b.append('[');
   for(int i=0;i<ts.size();i++){if(i>0)b.append(',');double t=ts.get(i);layout.getJugglerPosition(j,t,c);c.setZ(c.getZ()-100);coord(b,c);b.append(',').append(num(Math.toRadians(layout.getJugglerAngle(j,t))));}b.append(']');
  }b.append("],\"hands\":[");
  // Which jugglers ever hold a prop: the see-saw transform below must never touch a
  // juggler whose hands carry balls, or the hand/ball contact would break.
  var holdsProp=new boolean[p.getNumberOfJugglers()];
  for(int path=1;path<=p.getNumberOfPaths();path++)
   for(var l:layout.getPathLinks().get(path-1))if(l.isInHand())holdsProp[l.getHoldingJuggler()-1]=true;
  var hx=new double[p.getNumberOfJugglers()][2][];var hy=new double[p.getNumberOfJugglers()][2][];var hz=new double[p.getNumberOfJugglers()][2][];
  for(int j=1;j<=p.getNumberOfJugglers();j++)for(int h=0;h<2;h++){
   var x=new double[ts.size()];var y=new double[ts.size()];var z=new double[ts.size()];
   for(int i=0;i<ts.size();i++){layout.getHandCoordinate(j,h==0?JmlEvent.LEFT_HAND:JmlEvent.RIGHT_HAND,ts.get(i),c);x[i]=-c.getX()/100;y[i]=c.getZ()/100;z[i]=c.getY()/100;}
   hx[j-1][h]=x;hy[j-1][h]=y;hz[j-1][h]=z;
  }
  // Optional hand handling, opt in per line via animprefs:
  //   hands=mirror - force the left hand to be the right hand mirrored in x, so both arms
  //                  move symmetrically. JML lays the two hands out independently, so a
  //                  prop-less juggler's hands otherwise disagree in height/depth (the left
  //                  hand ignores the track's y/z entirely).
  //   hands=seesaw - mirror the right hand's vertical track onto the left about its mean, so
  //                  one arm rises while the other falls.
  // Both are skipped for jugglers that hold a prop (that would break hand/ball contact).
  boolean mirror=prefs.contains("hands=mirror"),seeSaw=prefs.contains("hands=seesaw");
  if(mirror||seeSaw)for(int j=1;j<=p.getNumberOfJugglers();j++){
   if(holdsProp[j-1])continue;
   var right=hy[j-1][1];var left=hy[j-1][0];
   if(mirror){
    var rx=hx[j-1][1];var rz=hz[j-1][1];var lx=hx[j-1][0];var lz=hz[j-1][0];
    for(int i=0;i<left.length;i++){left[i]=right[i];lx[i]=-rx[i];lz[i]=rz[i];}
   }else{
   var rx=hx[j-1][1];var lx=hx[j-1][0];
   double meanY=0,meanX=0;for(int i=0;i<right.length;i++){meanY+=right[i];meanX+=rx[i];}meanY/=right.length;meanX/=right.length;
   for(int i=0;i<left.length;i++){left[i]=2*meanY-right[i];lx[i]=rx[i]-2*meanX;}
   }
  }
  for(int j=1;j<=p.getNumberOfJugglers();j++)for(int h=0;h<2;h++){
   if(j>1||h>0)b.append(',');
   b.append('[');
   for(int i=0;i<ts.size();i++){if(i>0)b.append(',');b.append(num(hx[j-1][h][i])).append(',').append(num(hy[j-1][h][i])).append(',').append(num(hz[j-1][h][i]));}
   b.append(']');
  }
b.append("],\"props\":[");
  for(int path=1;path<=p.getNumberOfPaths();path++){
   if(path>1)b.append(',');var def=p.getProps().get(p.getPropAssignment(path)-1);
   b.append("{\"type\":").append(quote(def.getType())).append(",\"mod\":").append(quote(def.getMod())).append(",\"positions\":[");
   for(int i=0;i<ts.size();i++){if(i>0)b.append(',');layout.getPathCoordinate(path,ts.get(i),c);coord(b,c);}b.append("],\"owners\":[");
   for(int i=0;i<ts.size();i++){
    if(i>0)b.append(',');double t=ts.get(i);int owner=-1;
    // Half-open intervals give the state immediately after a boundary.
    for(var l:layout.getPathLinks().get(path-1))if(t>=l.getStartEvent().getT()-1e-10&&t<l.getEndEvent().getT()-1e-10){
     if(l.isInHand())owner=(l.getHoldingJuggler()-1)*2+(l.getHoldingHand()==JmlEvent.LEFT_HAND?0:1);break;
    }b.append(owner);
   }b.append("]}");
  }
  return b.append("]}").toString();
 }
 public static void main(String[] args) throws Exception {
  // Bakes only what has changed since the last bake; --all bakes everything again.
  boolean all=args.length>0&&args[0].equals("--all");if(all)args=Arrays.copyOfRange(args,1,args.length);
  if(args.length<2)throw new IllegalArgumentException("Usage: ExportCatalogue [--all] <patternDir>... <outputDir>");
  var cache=readCache();String engine=engine();int unchanged=0;long saved=System.nanoTime();
  var inputs=new ArrayList<Path>();for(int i=0;i<args.length-1;i++)inputs.add(Path.of(args[i]));
  Path out=Path.of(args[args.length-1]);Files.createDirectories(out.resolve("clips"));var rows=new ArrayList<String>();int failed=0;
  for(Path input:inputs){
  try(var files=Files.list(input)) {for(var file:files.filter(f->f.toString().endsWith(".jml")).sorted().toList()){
   var parser=new JmlParser();parser.parse(Files.readString(file));var list=new JmlPatternList(parser.getTree());int count=0;var seen=new HashMap<String,Integer>();
   for(int row=0;row<list.getSize();row++){
    var rec=list.getLine(row);if(rec==null||!rec.getCanAnimate())continue;String name=rec.getDisplay()==null?"":rec.getDisplay();
    String key=id(file.getFileName().toString(),name,seen.merge(name,1,Integer::sum));
    String metadata="{\"id\":"+quote(key)+",\"name\":"+quote(rec.getDisplay())+",\"collection\":"+quote(list.getTitle())+",\"sourceFile\":"+quote(file.getFileName().toString())+",\"sourceRow\":"+row+",\"notation\":"+quote(rec.getNotation())+",\"animationPrefs\":"+quote(rec.getAnimprefs());
    try {
     Path clipFile=out.resolve("clips/"+key+".json.gz");String madeFrom=fingerprint(engine,list,rec),there=Files.exists(clipFile)?sha(Files.readAllBytes(clipFile)):"";
     var baked=cache.get(key);
     if(!all&&baked!=null&&baked.input().equals(madeFrom)&&baked.clip().equals(there))unchanged++;
     else{
      var p=list.getPatternForLine(row);String clip=export(p,rec.getAnimprefs()==null?"":rec.getAnimprefs());
      var bytes=new ByteArrayOutputStream();try(var gz=new GZIPOutputStream(bytes)){gz.write(clip.getBytes(StandardCharsets.UTF_8));}
      String made=sha(bytes.toByteArray());if(!made.equals(there))Files.write(clipFile,bytes.toByteArray());
      baked=new Baked(madeFrom,made,",\"status\":\"ready\",\"jugglers\":"+p.getNumberOfJugglers()+",\"props\":"+p.getNumberOfPaths()+",\"basePattern\":"+quote(p.getBasePatternConfig())+",\"bounce\":"+p.isBouncePattern()+"}");
      cache.put(key,baked);
      // Kept as it goes, so that a bake that is stopped can carry on from there.
      if(System.nanoTime()-saved>5e9){writeCache(cache);saved=System.nanoTime();}
     }
     rows.add(metadata+baked.entry());
    }catch(Exception e){failed++;rows.add(metadata+",\"status\":\"error\",\"error\":"+quote(e.toString())+"}");System.err.println(file.getFileName()+":"+row+" "+rec.getDisplay()+" : "+e);}
    count++;
   }System.out.println(file.getFileName()+" : "+count);
  }}
  }
  Files.writeString(out.resolve("catalogue.json"),"{\"version\":1,\"engine\":\"Juggling Lab 1.7.8\",\"sampleRate\":120,\"entries\":["+String.join(",",rows)+"]}\n");
  writeCache(cache);
  System.out.println("Exported "+rows.size()+" entries; failures: "+failed+"; unchanged: "+unchanged);
 }
}
