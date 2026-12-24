import { NAMES } from './arabic-names.js';
// A customer's name typed in English → Arabic, for Apex (Karim 12-22 «أسماء العملاء فيها مشاكل كتير جدا»: «Abd Elrahman» came
// out «عبد الرهمان», «Nour Eldin» «نور علاء الدين», «Samia» «سامي»). Names only: addresses and notes stay in translate.js.
// The order: what staff taught → this list → the older list → a name put together (عبد/ال/أبو/الدين/الله) → a spelling with
// letters left out → two names stuck together → spelled out. A close spelling never turns into another person's name.
// The first part is Karim 12-24 («شوف أسماء العملاء آخر 4 أيام»): read against 20,600 real customer names, it wins over the lines after it.
const LIST = `
بركات barkat
جويلي gwely gweily
أبو\u00a0عش aboueash
أبو\u00a0عيسى abueisa aboueisa
صحاف sahaf sahhaf
عهد ahed
حبانة habana
حلو helw
حذيفة hudaifa huzaifa hozaifa hothaifa hodaifa
محمود mohmoud mohmod
عريني ariny
ماريبيل maribel
قدوسي kadosy
عليمي alimi
العليمي alalimi
أبل apple
الفرح elfarh
إيريني ereeny
أهاد ahad
شقرة shakra
شايب shaib shayeb
توفيق tofeig
ريمي remi remy
جوهر jawhar gawhar gohar
غنيمي ghonemy
عزو ezzo
فيرا vera
زاك zach zack
تقى toaa toqa
مسلم muslim
وسن wasen wasan
مارادونا maradona
أمورة amoora
صبري sabre
فرح farrah
عبسي abse
رحمن arhman
عطا atta ata
رحمن rahman rhman rahmn
لطيف latif latef lateef
عبدالعال abdelal abdulal
عبدالله abdulloh abdalluh abduallah abdallh
عبدالسلام abdesalam
عبدالرحمن andulrahman abdorahman abdelhrman
عبدالحميد absulhamid adbelhamid
عبدالجبار absuljabbar abduljabbar abdeljabbar abdelgabbar
عبدالحكيم abdelhk
عبداللطيف ablatef
ماريو mario
ميدو mido medo mido7
خاطر khater khatir
مهران mahran
سري serry serri seri sery
عمارة omara emarah
الألفي elalfy
ألفي alfy alfi
جادو gado
مادونا madonna madona
ماريان marianne
كوكي koky koki
العوضي elawady alawady
كاريمان kariman karimaan
وئام weam wiam weaam
صليب salib saleeb saliib
سعيد saed saaid
نوفل nofal noufal nawfal
بسملة basmala basmalla
راضي rady radi raady
نونا nona nonna
محمد mahmd mohd mahmed mahamed mhamed mwhamed mohammmad muhammmad mahamat mohhamed mmohamed
حبيبة habeba habeeba habebaa
نايف naif naiif nayef nayf
أنصاري ansary ansari
الأنصاري alansary alansari elansary
إلياس elias
وعد waed
مدني madany madani medani
ماضي mady maady
كارين karen karin
مروان marawan
باشا basha pasha
والي wally waly wali
آلاء aalaa aalaaa
روني rony ronny
هيكل heikal haikal hekal hikal
بغدادي baghdady baghdadi boghdady boghdadi bughdadi
بكير bakir bakeer bakier
بيبو bebo bibo
فخر fakhr
نونو nono nounou
فواز fawaz fawwaz
أنور anwer
بدران badran
إيثار ethar ithar
برسوم barsoum barsom
شلتوت shaltout
مقصود maksoud maqsoud maksod
ستار sattar
إميل emil emile emeel
بودي body boody boudy
عارف aref arif
روكا roka
لولا lola lula
جو joe joo jo
زيان zayan
جوجو jojo gogo jogo
مورا mora
باكينام pakinam bakinam
شبراوي shabrawy shabrawi
بشرى boshra boushra bushra bushraa
لولي loly loli lolly
ميلاد melad milad meelad miled
مومو momo
صديق siddig siddik siddiq seddik sedik seddiq saddik saddiq sedeeq sadeeq
حسين hussen hosen
ماجد magued majed maged
رولا rola
ناجح nageh nagih
سفيان sofian sofyan soufian sufian sofyane
عرابي orabi oraby aoraby
دهب dahab
خان khan
لولو lolo lulu
دودو dodo dudu
إيريني ereny eriny ireny irini erini
مي maii maie maay may mai
وجيه wageh wajih wageeh wagieh wagih
موريس maurice moris mories
باهي bahi bahey bahy baahy
ميمو mimo memo
جيسي jessy jessie jassy
باقي baky baki
ضرغام dorgham dergham durgham dargham
فدوى fadwa
جبالي gebaly gabaly gebali jabali
موها moha
نافع nafea nafie nafeaa nafe3
عبادي abady abadi
مندو mando
سجى saja saga sagaa
الأزهري elazhary alazhary elazhari
أزهري azhary azhari
إيناس enass
نينا nina
جنى gana
أندي andy
برنس prince prins princ
البرنس elprinc elprince
صواف sawaf sawwaf
ميري mery merry
جاويش gawish gaweesh gaweish
قناوي kenawy qenawy kenawi qenawi kinawy
مشعل mashaal mashal meshaal meshal mishaal
مصلح mosleh moslih musleh
همسة hamsa hams
بيشو besho bisho
شامل shamel
ياسين yassen yasen yasein yassein
بشير basher
عرفان erfan irfan
الدكروري eldakroury eldakruryy eldakrory
دكروري dakroury dakrory dakrouri
مهاب muhab mohaab
إمبابي embaby imbaby embabi
شوشو shosho
شادن shaden shadin
هدير hader
العلماء elolama
نبي nabi naby
هيدرا hedra hidra
عدي oday odai odayy udai uday
فرج farg faraj
صبان sabban
نيرفانا nervana nirvana nerfana
بشاي bishay beshay beshai
سلافة solafa sulafa
زيدان zidane zidan zedan ziedan zeidan
فريد fared faryd
طعيمة toema toaima toeima taima tuaima tooema
شاهين shahine shaheen shahien
وليد waled walied
بشارة beshara bishara bechara bshara
هجرس hagras hagrass
إيمان imane
مطر mattar matar
جيجي gigi
نوار nawar nawwar
مهرة mohra muhra mahra
مارتن martin
الأشقر elashkar elashqar alashkar
أشقر ashkar ashqar
غفار ghaffar ghafar
توكل tawakol tawakkol tawakul
سعفان saafan safan
سدرة sedra sidra
نيمو nemo
نودي nody noudy
غزاوي ghazzawy ghazawy ghazzawi
مهيتاب mahetab mahitab mahytab mahetap
بشار bashar
فرحة farha farhaa
ساجدة sagda sajda sajida
شحات shahat
الشحات elshahat alshahat
عهد ahd
تيري terry
كوكو koko
منسي mansy mansi
بكار bakkar bakar
بلتاجي beltagy beltagi
باكر baker
عايش ayesh aaesh
جريس grace
عودة ouda oda auda awda
عويضة eweda ewedah oweda ewide ewaida
رازق razek
نجدي nagdy nagdi
إدريس idris idriss edris idrissa
كبش kabesh kabsh
حسونة hassouna hassona hasouna hassuna
زكري zekry zikry zekri
غالب ghaleb ghalib
هانم hanem
غنيم ghonem ghoneim ghonaim ghoneem ghonim ghunaim ghoniem
جودت gawdat
هويدا howaida huwaida hewaida hwaida howayda
شدوى shadwa
بيبرس babers bebars baybars bibars
جايدا jayda jaida
مقلد maklad makled meklad mokled miklad
جود joud jood
مفتاح moftah muftah meftah
حلاوة halawa
أبو\u00a0العيش aboueleish aboeleish abouelesh
بسيسو bseiso bsiso besiso
مودي mody moudy moody
عبدالمجيد abdulmajeed abdelmegid abdelmegeed
نزار nezar nizar
أرميا armia ermia
غندور ghandour ghandoor
سمسم smsm semsem simsim
ديدا dida
عبودة aboda abouda
عبودي abodi aboudy aboudi abody
شريف shiref shrif shrief shereif
جورج georges george gorge
ريمان reman riman
مرجان morgan
بشر besher
مجيد mageed majeed
واحد wahed
شامة shama
طايل tayel tayil
محمود mahmoued mahmoudd
توتي toty toti
رودي rody
سند sanad
عنبر anber anbar
شرابي sharaby sharabi
وهاب wahab wahhab
شهدان shahdan
عليوة elewa eliwa oliwa eleiwa
زهني zohny zehny
شيري shiry shery sherry cherry cheri
توتو toto
نجيب nageb nagiub naguib nagib nageeb negib nageib naguieb najib
تمراز temraz timraz
غصون ghoson ghosoun ghusoon ghosson ghusun
بنيامين benyamin benjamin beniamin benyameen
العمدة elomda
عمدة omda
سرايا saraya
هليل heliel hilail helail heleil hlel
سعدني saadny saadany saadani sadany saadni
السعدني elsaadany alsaadany alsadany elsadany elsaadny elsaadani
هندام hindam hendam
هباني habbani habani
وحش wahsh
كاي kay
ويلي willy
واكد waked wakid
مخاليف makhalif
عاصي assi assy asy asi
العاصي elassi alassi
مزروع mazrou mazrouh mazroua mazroue
حتحوت hathout hathoot hat7out
حكيم hakem
يكن yakan
معتصم mutasim motasem moutasem moatasem mutassim muatasim
صقر saker saqer sakr sakkr
أبو\u00a0عقيل aboakil
عقيل okiel okeel akeel aqeel oqail ogail
قطامي kotamy
روما roma
بجوري bagoury bagouri bagory
مهتدي mohtady mohtadi
نبهان nabhan
سونيا sonya sonia
ميخا mikha mekha
رافائيل rafael raphael rafaeel
هويدي howaidy hewedy hewedi howedy hewidy
جبرة gabra
هندي hindy hindi hendy
كرماني karamany
ندى nda
مخلوف makhlouf makhlof
صبح sobh
خوري khoury khouri khory
فاخوري fakhoury
نورين nourine
ميخائيل mikhail mekhaeil mekhail mikhaiel
سنبل sonbol sonbl sunbul
فتحي fathe fathey fatehy fathii
جليل galil
زعفراني zaafarany zafarany zaafarani
صوابي sawaby
مصطفى mostsfa mostafaaa mosatafa mostapha mustafaa moustapha
زردق zordok zordoq
عجلان aglan ajlan
إسطفانوس estafanous stefanous estefanos
دعاء douaa duaa doaaa
ريمون remond remon raymond raimon
كركور korkor karkour korkour
جاهين jahien gahin gaheen jahin
زيتون zaitoun zaytoon zeitoun zaytoun zayton
فاخر fakher
متى matta
رحاب rihab
نسرين nissren nesren nisren nessreen nisreen nesreen nesrine nesrin
القللي elkolaly elkolally
قللي kolaly
واصف wassif wasef wasif wassef
خالد kahled khaledd khald
روشان roshan
عراقي eraky eraki iraqi iraki
منة menaa
بندق bondok bondoq bonduk
معلوف maalouf
أبو\u00a0جبل abogabal abougabal
شانتال chantal
أنسي onsy
رواني rewany
زيكو ziko
مادو mado
رفعت reffat refaat rifat
دحروج dahroug dahrog dahroog
صيام seyam siam siyam siyaam
غنيمي ghoneimy ghonaimy ghonimy ghoneimi
تيفا tefa
لؤي loay louay luay loai
كيلي kelly
ميا mia
دراز draz deraz
بهجة bahja bahga
أديب adeeb adib
هنداوي hindawi hendawy hindawy hendawi
نينو neno
بيروت bayrout
كيرو kero kiro
بابكر babiker babikir babikr
سهيل sohil sohail suhail soheil
سليمان sulemann solaiman soulayman solimaan
سماك samak
غلاب ghallab
بابلي bably
خليفة khalefa khalifa khaleefa
شمعة shamma shammaa
جباس gabbas
نوران nourane
فريج frieg freig
يسر yousr
واصل wassel wasel
بريك breik breek
نسان nassan
كيرا kira
مطاوع metawea metawie metawei metawaa metwaa
شوربجي shourbagui shorbagy shorbagi shourbagy
أبو\u00a0عوف abououf aboaouf abouaouf
دقاق dakkak
هوبا hooba
شلش shalash
أغا agha
العزيزي elazizi elazizy
عزيزي azizi
راجية ragia ragya
سويدان swidan sweedan swedan suwaidan swidaan
تمساح temsah temsa7
درويش darwesh darwish darweesh darweish darwiish
نير nayer nayyer
حميدة hemeda hemida hmeda hameda hemeida
سوزي suzy suzi
ميار miar
يسى yassa
نسيم nassem nassim
فرغل farghal
ماجو mago
أول auwal
طلبة toleba tolba
طراف tarraf taraf
أنطوني antony anthony
ماجي magui magy maggy
عباسي abbassi abbasi abassi
ناش nash
دوسري dossary dosary dosari
كينج king
كامل kamil kaamel kamel
كميل kameel
شيرازي sherazy shirazi
برناوي barnawi
دهماني dahmani
دمراوي damarawi
مارثا martha
إيزيس izis isis
منذر munzer monzer monther munther
لمار lamar
كومي komy komi
ميادة maiada maiyada mayada mayadah
إكرامي ekramy
رونا rona
رباح rabah
سعادة seada saada
نائل nael
أرسلان arslan aslan
جنيدي genedy geneidy guenedi goneidy gneidy
خطوة khatwa
تيمور taymour teymour taimour
سكري sokary sokkary sukkary
الجبل elgabal
دغيم degheim
زويل zowail zewail
وفدي wafdy
مبروك mabrok mabrouk mabrook
منصور mansor
جبارة gobara gebara gabara
نجار ngar
غويبة ghoweiba ghowaiba
كيمو kemo kimo
داهر daher
كمال kmal kamaal
دبور dabbour dabour
عيسى eissa issa essa isa eisa esa
أحمد ahmeed ahamd ahmedd ahemd ahmmed ahmee amed ahme aahmed
أمينو aminu
صفوان safwan
عمر omr omer umar omaar 3omr
أولجا olga
ريس rayes rayyes
رواش rawash
عائشة ayesha aisha aysha aicha aesha
سلمي selmy
زيني zeiny zainy zeini zieny zaini
شعث shaath
نوشي noshy
دعبس deabes deebes daabes daabisse
أناستاسي anastassi
كارلو carlo
نواف nawaf nawwaf naouaf
زهدي zohdy zohdi
تسبيح tasbeeh tasbih tasbeh
ممدوح mmdoh mamdoh mamdooh mamdouhh
حشيش hashish
أكرم akrm
رايا raya
حسنين hassanen hasanen
أسمر asmar
الأسمر elasmar alasmar
أشرقت ashrakat ashrkat ashrakt ashraqat ashraket
زعرور zaarour
ناني nany nani
لويس louis lewis
فارس farse fares
شاهي shahy shahey
غنيمة ghonima ghoneima ghanima
إيلاريا elaria ilaria
رفقة refka rofqa refqa
ليان layan lyan
مسلم mosalam mosallam mesallam mousalam
شرارة sharara
خضر khadr khoder khedr khidr khodr
إسراء isra essra esraaa
كنزي kinzy kenzy kenzi kinzi
جبران gobran gibran
سكر soker sokar sukkar
وديع wadea wadie wadee3 wadeea wadiaa
ناتاليا natalia
حراس harras
معن maan
دام dam
عماد amd emaad amad
وفيق wefik
حسن hassn hassen hassann hsn hasn
علوان elwan olwan
صهيب sohip sohaib soheeb suhaib sohayb
خضير khodeir khodair khudair khodier
طهطاوي tahtawy tahtawi
سمنودي samanoudy
صفتي safty safti
قطبي kotby
سبكي sobky sobki
مسلمي mesallamy mosallamy mesalamy
مقدم mokadem mokadam moqadem mokaddem
مهندس mohandes mohands
شعشاعي shaashaey
تهامي tohamy tohami tuhami
طويل taweel tawil tawel tawiel
أمين amien amen
سلاب sallab
جنايني ganainy ganayny genainy ganaini
حصري hosary husary hosari
رزاز razzaz
رصاص rasas rassas
سمري semary samary
سحيمي sehemy sehaimy sohaimy
ضبع dabaa dabea eldabe3
الضبع eldabaa eldabaah
منعم monaem moneam menam moneim monam moniem monem
ماحي mahy
مراسي marasy
مرسي morsy morsi moursy mursi moursi mursy
بحيري behery beheiry behairy behiry behiri behary bihery behehry
حضري hadary hadry
شحري shahry
معداوي maadawy maadawi
سيد sayd sied
السيد elsayd alsayd elsayid elsaiyed
شاعر shaer shaar
الشاعر elshaer alshaer elshaar
الشعاري elshaari
شعشوع shaashoua
جعلي gaaly gaali
الجعلي elgaaly elgaali
الهبا elhabbaa
حدبة hadba
الديري eldeery
طيار tayar tayyar
كحلاوي kahlawy kahlawi
حملاوي hamalawy hamlawy
فاهم faahem
فحل fahl
موجي mogy mougy mogie mougi
قهوجي kahwagy kahwagi ahwagy qahwagi
قليوبي kaliouby kalioubi kalyoubi qalyoubi kaliuby
صايغ sayegh saigh sayigh saygh
أفوكاتو avokato avocato
كشلان kashlan
كشري koshary
زواهري zawahry zawahri zawahiri
رومي roumy
الدريوي eldreawy
بارودي baroudy baroudi
بترولي betroly
بطراوي batrawy batrawi
بقطر boktor boctor bokter
بطل batal
سنوسي senousy senoussi sanousi
سقاف sakkaf
دندراوي dandarawy dandrawy
عبسي abssy absy absi
عبثاني obthany
العبثاني alobthany
عيسوي essawy eissawy esawy essawi issawi
الشيخة elshikha
شامخ shamekh shamikh
شباسي shabassy
طبال tabbal
شوري shoury shory
شورى shora shoura
سبيع sebea sebaa
سباعي sebaie sebaay
سمرة samra
شمري shammary shammari
حمدان hamdan hamadan
حماد hammad
حمدين hamadien hamdien
همداني hamadany
حلمي helmi hilmy
حموري hamory hamoury
حالم halem
هالة halla hala
حشاد hashad hashhad
أصيل aseel asil
أبو\u00a0دنيا abodonia aboudonia abudonia
أبو\u00a0كيلة abokila aboukila
أبو\u00a0شعيشع abousheisha
أبو\u00a0الغيط abulgheit aboelgheit abouelgheit aboulgheit
أبو\u00a0مسلم aboumoslem abomoslem aboumosallam abomosalam
أبو\u00a0حسين abuhussein abohussein
أبو\u00a0سن abusin abosen
أبو\u00a0الفتوح aboufotouh abofotoh
غيط gheit
جبري gabry gabri gapry
مجدي magdii magdy majdi
مجد majd
مرعي mariee maree marey maraay mariey
مرزوق marzok marzouk marzouq
محروس mahroues mahrous mahrouss
متري metry mitri
مطرة matra
مهابة mahaba
مرمي marmy
مرشدي morshidi
مهدي mehdi mehdy
مكاوي mekkawy mekawy mekkawi
مستكاوي mestekawy mistikawy
مالح maleh
الملاح elmallah almallah elmalah
ملاح mallah
موهوب mawhoub
نافدي nafdi
نحلاوي nahlawy
نسر nesr
نصير nosseir nosair nossair nosier noseir noser nosser nusair nossier
نمير nomair nomeir numair
نمرسي nomrosy nomrossy
نعماني nomany nomani noamany
نعمان noaman nouman numan noman
نشار nashar nashaar
نويشي newishy neweshy
نواصرة nawasra
نعمة neama nema naama neima
نعيم naeem naim naiem
نجاح nagah najah
فلسطيني flsteny falasteny palestiny falastini
فخري fakhri fakhry
فايق faek fayek faeq faiq fayeq
فيصل faisal feisal faysal fisal
فودة fouda foda fodah foudah
فوزي fwzy fawzi fouzy
فضل fadl
فلاح fallah
فراج farrag
فرحات farahat farhat
فرحانة farhana
فرحاني farhani
فاطمة fatmaa fatema fatima
فيتوري faytouri
قاسم kassem qasim qassem kasem kasim
قداح kaddah kadah
قبضة qabda kabda
قوجي kougy
قوي kawi
كارم karem
كريم kariem kareim kreem kareeem
الكريم elkarem elkarim elkareem
كنعان caynaan kanaan canaan kenaan
كعب kaab
كتامي katamy
كاتب kateb katib
كرملاوي karmalawy
كرموز karmoose karmouz karmooz
كشتي keshty
كروز cruz
كاميليا camellia kamelia camelia
كاميل cammile camille kamille
كريستينا chirstina christina cristina kristina
كندة kenda
كوثر kawther kawthar kauthar
لميس lamees lamis lameis
لوجين lujaina logina logyn logine loujain lojain lojayn
لينا lena leena
ليلي lily lilly lili
ليندا linda
لوتس lotus
لطفي lotfe lotfi lotfy loutfy lutfi loutfi
لمعي lamey lamei lamie
مقبل mokbel mokbil mukbil
مديح madeeh
مروة marwaa marwah
ميساء maysa maissa mayssa maysaa
ميرام miram
مرام maram
مازن mazzen
محي mohy mohi mohey mohie
مهند mohanad mohaned mohanned mohannad muhannad mohand
مختار mokhtar mohktar mukhtar moktar mokhtaar
مرتضى mortada murtada mortadha
موسى mousa moussa musa mosa moosa
معوض moawad moawwad mowad moawed
معاذ moaz moaaz muaz moaath muath mouaz
معز moez moeiz
منتهى montaha muntaha
منير mounir moneer monir munir mouner monier mounier
مؤمن moamen momen moemen moumen mo2men
منى monaa mouna
موني moony
مهيب mohib mohieb
موفق mowafak mowaffak
هبة heba habaa
هشام hisham hesham hishan hicham heshaam
خميس khamis khamees khames
هنيدي heneidy hneidy
هنيش hnish hneish
هواري hawwary
هراوي herrawy herrawi harrawy
الهراوي elherrawy
هايدي haidy haidi heidi haydi haidee hydi
هيثم haitham haytham haissam haithem hitham haisam
حازم hazem hazim
حاتم hatem hatim
حامد hamed
حميد hameed hamid
حسناء hassnaa
حسب hasab hassab
حسبو hasabo
حجازي hegazy hegazi higazy higazi hejazi hijazi hegazii
حجاج haggag hagag hajjaj
حجاوي heggawi heggawy
هدهود hodhod hadhoud
هويس hewis
داليا dalia dalya dahlia daliaa
درديري dardery dardiry
دياب diab diaab dyab deyab
دولت dawlat
ديمة deema dema
ديما dima
ضياء diaa dia deyaa diya
ضياء\u00a0الدين diaaeldin diaeldin diaaeldeen
رنيم ranim raneem
رفيق rafiik rafik rafeek rafiq
ربيع rabei rabie rabea rabee
رشيدي rashidy rashidi
رحيمي rahimi
رؤوف raoof
رزق rizk rzk rizq rezk rezq
رقية ruqia
رجاء ragaa ragaaa
رضا redaa
رضوى radwa radwaa
ريحان rihan rehan rayhan
ريهام riham reehaam
رهف rahaf
رسلان raslan
رباب rabab
رفيدة rofaidah
ريان rayyan
روضة roda rawda
رودينا rodina rodyna rodayna rodaina rodeina
روجينا rojina rogina rojeena
رخاوي rakhawy
سالي sally saly
سميرة samera
سمير sameer
سامر samer saamer
سجاد sagad
سماحي samahy
سراج serag siraj sirag seraj
سرور sorour soror srour surour seror
سعودي seoudy saoudy
سليم sleem slim sliem
سوهاجي sohagy
سنهوري sanhoury
سويلم sweilam swilam swelam swilem
السجاعي elsegaey
سحراوي sehrawy sahrawy
سيف seif sayf saif seef
سيوفي sayoufy siofy
سلامون salamon
شاكر shaker shakir
شبانة shabana shaabana
شبيني chebiny shebiny shebini
شبيك shabaik shobaik shobeik
شربيني sherbeny sherbeeny sherbini
شحاتة shehata shihata shhata shehataa shehatah
شعبان shabaan shaaban shaban shaabaan
شعلان shalan shaalan shalaan
شعراوي sharawy shaarawy sharawi shaarawi
شلبي shalaby shalby shalabi chalabi chalaby shalbi
شمس shams
شناوي shenawy shennawy shenawi
شنب shanab
شوقي shawky shawki shawkii shawqy shoky shouky
شوبكي shobky shobaky shobaki shoubaky
شوبري shobary shobry shoubary
الشوبري elshobary elshobry elshoubary
شويخ shewikh
شويمي shwemy
شيال shayal shayyal
شهاوي shahawi
شيمي shemy
شيماء shaimaa shimaa shaymaa shaima shima shimaaa
شهيرة shahira
شذى shaza shatha
شريهان sherihan sherehan
صبري sabry sabri sapry sapri
صدقي sedky sedki sidky sidki
صلاح salah salaah
صديقي siddiqi siddiqui
صنديد sandid
صاوي sawy
ضاحي dahy dahi dahey
طارق tarek tarik tareq tariq tareek tarec
طوخي tookhy
طنطاوي tantawy tantawi
طه taha
طاحون tahoun tahon
طولان toulan
عادل adel adil aadel
عاشور ashour ashor
عبد abd
عبيد ebeid ebid obaid obeid ubaid
عبادة ebada obada
عبلة abla
عبير abeer abir
عثمان osman othman ottman usman uthman
عجيزة ageeza agiza
عدلي adly adli
عرفات arafat
عرفة arafa arafah
عزب ezzab azab
العزبي elezaby elezabi elazaby elezzaby
عزبي ezaby ezabi
عسكر askar
عساكر assaker asaker
عصار assar
عطية attia atiya atia ateya attiya ataya attaya
عبدربه abdrabou abdrabo abdraboh abdrabbo
عقاد akkad akad akaad aqqad
عقبة okba
عكاشة okasha
علام allam alam
عمار ammar amar
عمروسي amroussy
عمري amri omari omary amry emary
العمري elemary alemary elomary alomary elamry alamri
عنتر antar anter
عنزي enezi anazi enzi
عوف auf aouf
عيد eid eed
عياد ayad ayyad
عيوشي ayoushy
غازي ghazy ghazi
غزال ghazal 8azal
غنام ghannam ghanam
غانم ghanem ghanim
غيطاني ghitany ghitani ghetany
الغيطي elghity
غفران ghofran gufran ghufran
غريب ghareeb gharib ghareib
فتوح fatooh fatouh fatoh
فتاح fattah fatah
طلعت talaat talat tallat talaaat
طوبيا tobia
يعقوب yacoub yakoub yaqoub yaacoub yakhoub yaqub jacob yaaqoub
يارا yara yarah
ياسمين yasmin yasmine yasmeen yasmen jasmine jasmin yassmin yassmine yassmeen
يمنى youmna yomna yumna yomnaa
يوسف youssef yousef yussuf yousif youssif ucef youcef yosef yousuf youssouf youssuf
يونس younis yonis younes younus yones youniss
يحيى yehia yahia yahya yehya yahiya yihia
يسري yousry yosry yossry
جمعة gomaa gomaaa goma gumaa jumaa
جمال jamel gamal jamal gamall
جمال\u00a0الدين gamaleldin gamaleldeen
جبريل gebril gibril gabriel jibril gobreal gobrial
جابر gaber jaber
جبر gabr gabre
جلال galal jalal
جميلة gamila jamila jameela gameela jamilla
جمانة jomana gomana joumana jumana jomanah
جودة gouda goda gooda jouda guda
جورجي georgy
جيلان jilan jailan gilan jaylan gelan jillan
جيهان gehan jehan gihan jihan
جهاد gehad jehad jihad gihad
جرجس gerges girgis guirguis gerguis girges gergis
حواش hawwash hawash
وهدان wahdan
وهبة wahba
وهبي wahby wahbi
وطفة watfa
وردة warda
وارث wareth warth
وصال wesal
وسام wesam wessam wisam wissam
عويس eweis owais ewis ewais oweis
عوني awny awni ouny
عشوش ashoush
عيشة eisha
ابتسام ebtesam ebtsam ibtisam ibtesam
إقبال ekbal iqbal ikbal
إبراهيم ebraheem ibraheem ebrahem ibrahem ebrahim ibrahim ibrahiem ibraheim ebrahiem brahim ibrahime ibrahimm
إسماعيل esmail ismail ismaeil esmaeil esmaiel ismaiel ismael esmaeel ismaeel
إسحاق ishak eshak ishaq isaac eshaq
أليس alice
ألفت olfat
ألبير alber albier
ألبرتو alberto
أشرف ashraf ashrf ashtaf
أسيوطي assiouty asyouti assiuty
أيوب ayoub ayoob
أيمن aimen
أنيس anis anees
أنس anas
أدهم adham
أريج areeg
آدم adam
آسر aser aaser asser
أباظة abaza
أباصيري abasiry abasery abassiry
الأباصيري elabasiry elabasery elabassiry
أبانوب abanoub abanob
أسامة osama ossama usama oussama osamaa osamah osam
أفرايم afram ephraim
زغلول zaghloul zaghlol zaghloool
زغبور zoghbor zoghbour
زكا zaka
زهراء zahraa
زهران zahran
زهرة zahra
زهيري zohery
زعتر zaatar
زاخر zakher
زخاري zakhary zakhari
زناتي zanaty zanati zanaaty
زهار zahar zahhar
الزهار elzahar elzahhar
الزهبي elzahby
الذهبي elzahaby elzahabi eldahaby
زارع zarea zare3 zaree zarie
زهراني zahrani zahrany
ثابت thabet thabit sabet sabit thabett
ثناء thanaa thana
ثريا soraya thoraya sorayya souraya
باسل basel bassel basil basl
باهر baher
بدير bedeir bedair bedeer bidair
بدر badr bader
بدور bodour bodor
بدوي badawi badawy badwy bedawy
بديعة badia
براء baraa
برعي borai borei boraii boraey boraie
البرعي elboraii elborai elboraey elboraie
برهام borham burham
برهومة barhoma
بسمة basma bassma basmaa basmah
بسيوني basyouni basiouny bassiouny bassiouni bassuony basiony basuony basyony bassyouni
بسوسي basoussy
بيومي bayoumi bayoumy bayomy baioumy
بولا bola boula
بول paul
بولس boules boulos poules
بيتر peter beter
بيشوي bishoy beshoy bishoi beshoi
بكر bakr
بكري bakry bakri
بنداري bendari bondary
بهاء bahaa baha bahaaa
بهجت bahgat bahget
بوسي bosy boosy posy possy pousy bousy
بوب bob
بيري pery bery perry
باري barry berry
بيرنادت beenadette bernadette
تامر tamer tamir
تغريد taghreed taghrid
تاج tag
تيسير tayseer taissier taysir taiseer tyseer
تهاني tahany tahani
توفيق tawfik tawfeek tawfek tawfiq tawfeeq toufik towfik
توماس tomas thomas
تونسي tonsy tonsi tunsi
تيجاني tigani tijani
حبشي habashy habashi
هاجر hagar hager hajar
إسكندر iskandar eskander iskander eskandar
إبتهال ebtehal ibtehal
آية ayaa ayaaa
رائد read
علي alii
فلورا flora
فيكتور victor viktor vector
كارلوس carlos
كيرلس kerolos kerollos kyrollos kirollos kerols kyrillos kirolos
كلارا clara
مارتيرا martera
مريهان mariehan
مرفت merfat mervet
مادلين madlin madline madeline madleen madlene
مجدولين magdoleen magdolin magdoline magdalene
ماهيتاب mahetabb
نانسي nancy nansy
نيللي nelly nelli
ميشيل michel mishel michelle
مايكل michael micheal maikel mikel
ميرا mira mera meera
ميرنا mirna merna myrna mirnaa
نورا nouraa
ناردين nardine nardeen nardin
عز ez
باز bazz
مفلح mofleh mofleh2
السجاني elsegany
حافظ hafz
آثار athar
ماريا meria
سحار sahhar
طحاوي tahawy tahawi
نووي nawawy nawawi
نبوي nabawy nabawi
هاشمي hashemy hashmy hashimi hashemi
هديل hadel hadeal
هدوى hadwa
هاروني haroony harouny
إلهامي elhamy elhami
هنا hannah
أميرة emera emira
جندي jundi jondi
تالا tala
سمر sammar
مرح marah
زارا zara
نصر nassr nsr
تيماء taimaa
مان man
صايم sayem
ساجد saged sajed
صبا saba
كارو caro
حارس hares haris
زكي zake
هيمان hayman
هندوسة handosa
أسوار aswar
ساهر saher
أمان aman
عابد abed
بسبوسة basbosa
مشيرة moushira moshira
حسيني hosaneey
جيار gayar
مغازي moghazy moghazi mughazy
مخيمر mekhimer mekheimer mokhaimer
مهرز mehrez
شامي alshami2
محمد mohamed mohammed mohammad muhammad mohamad mohamd mohmed mohmd mhmd muhamed mohamedd mohammd
أحمد ahmed ahmad ahmd ahmet ahamed
محمود mahmoud mahmud mahmood mahmod
مصطفى mostafa moustafa mustafa mostfa mustapha mostafaa
علي ali aly
علاء alaa alaaa
الله allah
عبدالله abdallah abdullah abdalla abdulla abdala abdullahi
عبده abdo abdou abdu
هبة heba hiba hebah hebaa
هبة\u00a0الله hebatallah hebatullah hebattallah hebaallah
منة menna mennah mena2 minna
منة\u00a0الله mennatallah menatallah mennatullah menatullah mennaallah mennatalla menatalla minatallah
سعد\u00a0الله saadallah
عوض\u00a0الله awadallah awadalla
عطا\u00a0الله atallah attallah atalla ataallah
فتح\u00a0الله fathallah fathalla
نصر\u00a0الله nasrallah nasralla
حمد\u00a0الله hamdallah hamdalla
جاد\u00a0الله gadallah gadalla
خلف\u00a0الله khalafallah khalafalla
خير\u00a0الله khairallah kheirallah khairalla
جاب\u00a0الله gaballah gaballa
رزق\u00a0الله rizkallah rizkalla
ضيف\u00a0الله defallah daifallah deifallah
دين din deen
حسن hassan hasan hasaan
حسين hussein hussien hussain hossein hussin hosein husein housein hossien
حسنين hassanein hassanin hasanein hassanien
حسني hosny hosni husni
حسنى hosna
حسام hossam hosam husam hussam houssam
حسان hassaan
حسناء hasnaa hasna
حسنية hosnia hosneya
سامية samia samya samiya samiaa
سامي samy sami sammy
سمية somaya somia sumaya somayya soumaya sumayya somya
سميرة samira sameera
سمير samir sameer
سمر samar
سمراء samraa
سما sama samaa
سامح sameh samih
سماح samah
سميحة samiha
هنادي hanady hanadi
هاني hany hani
هانيا hania haniya hanya haneya
هناء hanaa
هنا hana hanna2
جنى jana ganaa
جنة ganah ganna gannah janna jannah jenna genna
حنان hanan
حنين haneen hanin hanein
حنا hanna
نهال nehal nihal nehaal
نهلة nahla nahlah
نهى noha nuha nouha
نهاد nihad nehad
ناهد nahed nahid
علياء aliaa alyaa alyaaa aliyaa
عالية alia alya aliya aleya
مالك malek malik
مليكة malika maleeka
ملك malak mlk malaak
مريم mariam maryam mariem meriam maryem miriam mariaam
ماريا maria mariya
ماريان marian mariane
ماريانا mariana marianna
ماري mary marie
مارينا marina
مارين marine
مارتينا martina
مارلين marlin marleen marlene
ماري\u00a0لو marylou
شروق shorouk shrouk sherouk shorok shourouk shrook shorooq
إسلام islam eslam
سلام sallam salaam salam
شهد shahd shahed
شاهندة shahenda shahinda shahynda
شاهيناز shahinaz shahenaz
أبو\u00a0زيد abouzeid abouzaid abozaid abozeid abuzaid abuzeid abouzied abozied
زيد zaid zeid zayd zied
زياد ziad zeyad ziyad zyad zeiad ziead
زين zein zain zeen
زينة zeina zaina
زينب zeinab zainab zaynab zeynab zinab zenab
زايد zayed
أبو\u00a0العلا aboelela abouelela aboelola abouelola abolela
أبو\u00a0العينين aboelenein abouelenein aboulenein aboelenin abouelenin
العينين elenein elainein
علا ola oula
علاء\u00a0الدين alaaeldin aladdin alaaeddin aladin
أبو\u00a0بكر abobakr abubakr aboubakr abubaker aboubaker abobaker abubakar aboubakar
أبو\u00a0طالب aboutaleb abotaleb abutaleb
طالب taleb talib
أبو\u00a0الفتوح aboelfotouh aboulfotouh abouelfotouh aboelfotoh abolfotoh
فتوح fotouh fotoh
أبو\u00a0المجد aboelmagd aboulmagd abouelmagd
مجد magd
أبو\u00a0النجا aboelnaga abouelnaga
نجا naga
أبو\u00a0الخير aboelkheir abouelkheir aboelkhair
خير kheir khair
أبو\u00a0الحسن aboelhassan abouelhassan abulhassan
أبو\u00a0السعود aboelsoud abouelsoud
سعود soud saud souud
أبو\u00a0الوفا aboelwafa abouelwafa
وفا wafa
وفاء wafaa
وفيق wafik wafeek wafiq
ليلى laila layla leila lila leyla
عوض awad
عواد awwad
عز ezz
عزة azza
عزت ezzat ezat izzat
عزام azzam azam
عزب azab
عزيز aziz azeez
عزيزة aziza
عزمي azmy azmi
عز\u00a0الدين ezzeldin ezzeldeen ezeldin ezzaldin izzeldin ezzdin ezzeddin ezedin
نور nour noor nur nor
نورا nora noura norah
نوران nouran noran nooran
نورهان nourhan norhan nourhane norhane nurhan noorhan nourhaan
نورين noreen nourin norin noureen
نوريهان norihan nourihan
أنوار anwaar
أنور anwar
إيمان eman iman emaan
إيناس enas inas
أسماء asmaa asma esmaa asmaaa
آية aya ayah aia
آيات ayat ayaat
إيهاب ehab ihab iehab
أيمن ayman aymen aiman
أمينة amina ameena
أمين amin ameen
أميمة omaima omayma umaima omima
أمنية omnia omneya omniya umnia omnya
أمل amal aml
آمال amaal
أماني amany amani
أميرة amira ameera amera
أمير amir ameer
أمجد amgad amjad
أمنة amna
رنا rana
رانيا rania ranya raniya
رندا randa
راندا raanda
رضا reda rida redha ridha
رضوى radwa
رضوان radwan redwan
رشا rasha
رشاد rashad
راشد rashed
رشيد rashid rasheed
رشدي roshdy roshdi rushdi rushdy
رحاب rehab
رحمة rahma rahmah
رحيم rahim raheem
ريهام riham rihaam
رهام reham
رفيدة rofida rofaida rofayda rufaida
رؤى roaa roua
روان rawan rowan rwan
رويدا rowaida rowayda rowida ruwaida roida rewaida
روضة rawda rwda rouda
راوية rawya rawia
رقية rokaya roqaya ruqaya rokia rokaia ruqayya roqia rukaya
رغد raghad raghd
رغدة raghda
رأفت raafat rafat rafaat raaft
رفعت refaat rifaat refat refaaat
رؤوف raouf raof rauf raoof
رجاء ragaa ragaaa
رجب ragab rajab
راجي ragy ragi
رياض riad riyad riyadh reyad
رمزي ramzy ramzi
رمزية ramzia
رمسيس ramsis ramses
رمضان ramadan
رامي ramy rami
راما rama
رامز ramez
رائد raed
رائف raef
ريم reem rim
ريما rima reema
ريماس remas rimas
ريناد renad rinad
ريتاج retaj ritaj retag ritag
ريان rayan rayyan rian rayaan
رزان razan
روماني romany romani
رستم rostom rustom
سارة srah sra sara sarah saraa
سيرين sirine cyrine serine sereen
سيلين celine selin celin seline
سيلينا selina celina
سيليا celia
سيسيل cecile
سيد sayed sayyed sayyid saied2
السيد elsayed alsayed elsaid2 elsayyed alsayyed
سعيد saeed said saied saeid saaed
سعد saad
العلا elela elola
سعاد soad souad suad
سعودي seoudi saudi soudi
سلامة salama salamah
سلمى salma salmaa
سالم salem
سليم selim saleem salim seleem
سلوى salwa
سليمان soliman suleiman sulaiman sliman solyman suliman soleiman solaiman sulieman
سلمان salman
سهى soha suha
سهام seham siham sehaam
سهر sahar2
سحر sahar
سهير sohair suhair soheir
سهيلة sohaila sohila suhaila
سناء sanaa sana
سندس sondos sundus sondoss
ساندرا sandra
ساندي sandy
سوزان suzan suzanne sozan susan suzy2 souzan
سوسن sawsan
سوسو soso
سيف seif saif sief sayf seef
سيف\u00a0الدين seifeldin saifeldin seifeldeen saifuddin seifeddin
سرور sorour srour sroor
سمعان samaan semaan
شادي shady shadi
شادية shadia
شيماء shaimaa shimaa shaymaa shaima shymaa shimaaa sheimaa
شيرين sherine shereen sherin shirine shireen shirin
شريهان sherihan sheryhan shrihan
شريف sherif shereef shrif sharif cherif sheriff
شريفة sherifa
شرقاوي sharkawy sharkawi sherkawy sharqawi
شعبان shaban shaaban
شعراوي shaarawy sharawy shaarawi
شنودة shenouda shnouda shenoda
شناوي shenawy shennawy shinawy shenawi
شاكر shaker shakir
شكري shokry shoukry shokri shukri shoukri
شحاتة shehata shehatah shata shihata shahata
شوقي shawky shawki shauky shawqi
شوشة shousha
شبل shebl shibl
شلبي shalaby shalabi shalabe
شاهين shahin shaheen
شهاب shehab shihab chehab
شفيق shafik shafiq shafeek shafeeq
شافعي shafei shafie shafey shafeey
شمس shams
شرف sharaf
شذى shaza shatha
شويكار shewikar
صفاء safaa safa
صفوت safwat safwt
صفية safia safiya safeya
صابر saber sabir
صابرين sabrin sabreen sabrine
صابرينا sabrina
صبري sabry sabri
صبحي sobhy sobhi subhi
صبحية sobhia
صباح sabah
صادق sadek sadiq sadeq sadik
صديق seddik siddik sedik
صدقي sedky sidky
صلاح salah
صلاح\u00a0الدين salaheldin salaheldeen salahuddin saladin
صالح saleh salih
صالحة saleha
صقر sakr saqr
صوفي sofy
صوفيا sofia sophia sofiya
ضحى doha duha
ضياء diaa deyaa dia diaaa
ضيف deif daif
طارق tarek tarik tareq tariq tarec
طاهر taher tahir
طاهرة tahera
طه taha
طحان tahan
طاحون tahoun
طلبة tolba
طلعت talaat talat tal3at
طنطاوي tantawy tantawi
طلحة talha
عادل adel adil
عدلي adly adli
عدنان adnan
عاطف atef atif
عطية atia attia ateya attiya atteya atiya
عامر amer aamer
عمرو amr amro amrou
عمر omar omer umar oumar
عمار ammar amar
عمراني omrany
عمران omran imran emran
عماد emad imad
عماد\u00a0الدين emadeldin
عصام essam esam issam isam
عصمت esmat ismat
عفاف afaf
عفت effat
عبير abeer abir
عثمان osman othman
عكاشة okasha
علوان elwan
علي\u00a0الدين alieldin alieldeen
عائشة aisha aysha aicha aesha
عيسى eissa issa essa isa eisa eesa
عيد eid
عياد ayad
إياد eyad iyad
إياس eyas iyas
عنتر antar
عاشور ashour ashoor
عشماوي ashmawy ashmawi
عبد abd
عقيل akil aqeel akeel
عنان anan
عوني awny awni
عويس ewis eweis owais ewais
غادة ghada
غانم ghanem ghanim
غنيم ghoneim ghonim ghoniem ghneim
غدير ghadeer ghadir
غالي ghaly ghali
غريب gharib ghareeb
فاطمة fatma fatima fatema fatimah fatmaa
فاتن faten fatin
فادي fady fadi
فادية fadia
فايز fayez faiz
فايزة fayza faiza
فايد fayed
فؤاد fouad fuad foad foaad
فاروق farouk farouq faruk faroq
فارس fares faris
فرح farah
فرحات farahat
فرحان farhan
فرج farag faraj
فرغلي farghaly farghali
فريد farid fareed
فريدة farida fareeda
فريال ferial feryal
فتحي fathy fathi
فتحية fathia fatheya
فخري fakhry fakhri
فهد fahd
فهمي fahmy fahmi
فهيم fahim
فودة fouda foda
فوزي fawzy fawzi fauzy
فوزية fawzia fawzeya fauzia
فيروز fayrouz fairouz fairuz feiroz fayroz feyrouz
فيصل faisal faysal
فام fam
فيفي fifi
فيكتور victor viktor
فيكتوريا victoria
فيرونيكا veronica veronika
فيرونيا veronia
فيرينا verina verena
فيبي phoebe feby viby
فيليب philip philippe phillip
فيولا viola
قاسم kassem qassem kasem qasem kassim qasim
قنديل kandil qandil andil
قدري kadry qadry kadri
كريم karim kareem krim
كريمة karima kareema
كرم karam
كارم karem
كامل kamel
كمال kamal
كاميليا kamilia camelia kamelia camilia camellia
كاميلا camila kamila camilla
كارمن carmen karmen
كارما karma carma
كارول carol karol carole
كارولين caroline karoline carolin karolin
كارلا carla karla
كاترين catherine katherine kathrine katrine katren
كنان kenan kinan
كنزي kenzy kenzi
كندة kinda kenda
كوثر kawthar kawsar kauthar
كيرلس kirollos kerolos kyrillos kerollos kirolos kyrollos cyril2
كيفن kevin
كيان kayan kian
كلارا clara klara
لمى lama
لمياء lamia lamiaa lamya lamyaa
لميس lamis lamees
لبنى lobna loubna lubna
لبيب labib
لطفي lotfy lotfi loutfy loutfi
لطيفة latifa
لؤي loay louay luay loai
ليث laith leith layth
ليان layan leyan lian lyan layaan
لين leen lyn lynn
لينا lina leena
ليندا linda
ليزا lisa liza
ليلي lily lilly lili
ليديا lidia lydia
لارا lara
لارين larin
لورا laura lora
لورين loreen lorin lauren loren
لوجين logine lojine
لجين logain lojain loujain logayn lujain logyn
لوجي logy lojy
لوقا luka
ماجد maged majed majid2
ماجدة magda
ماجي maggie magy maggy
مجدي magdy magdi
مجدة magdaa
محب moheb
محرم moharam moharram muharram
محسن mohsen mohsin
محسنة mohsena
محفوظ mahfouz mahfoz
محروس mahrous mahros
محي mohy mohey mohi
محيي\u00a0الدين mohieldin mohyeldin mohyeldeen mohieldeen mohamyeldin
مختار mokhtar mukhtar moukhtar
مخلص mokhles
مدحت medhat midhat
مديحة madiha
مراد morad mourad murad
مرام maram
مروان marwan
مروة marwa marwah
مرقس morcos morkos markos marcos
مرسي morsy morsi
مرعي marey marie2 maree mar3y mar3i marei
مرزوق marzouk marzok
مؤمن momen moamen moemen moumen moamn
مؤمنة momena
مسعد mosaad mosad mossad
مسعود masoud massoud masood
مصعب mosaab
معاذ moaz muaz moaaz muath moath mo3az
معتز moataz motaz moutaz moatez
معتصم motasem moatasem
معوض moawad mouawad
مكرم makram
ملاك malaak2
ممدوح mamdouh mamdoh
منى mona mouna muna
منال manal
منار manar
منصور mansour mansor mansur
منير monir mounir muneer moneer
منيرة monira mounira
مها maha
مهاب mohab
مهند mohanad muhannad mohannad
مهيتاب mahitab maheetab
مهيار mahyar
مهي mahy
مودة mawada mawadda
موسى moussa mousa musa mosa
مونيكا monica monika
مونيا monia
مي mai may mayy
مايا maya
ميادة mayada
ميار mayar mayaar
ميان mayan
ميس mays
ميساء maysaa mayssaa
ميسة mayssa maysa maissa
ميرا mira meera
ميرنا mirna merna myrna
ميريت mirette merit meret
ميرفت mervat mirvat mervet
ميريهان merihan marihan mirihan merehan
ميرهان mirhan merhan
ميرال miral meral
ميرولا mirola
ميري merry
مينا mina mena meena
ميلاد milad
مايكل michael micheal maikel mikel mykel
ميشيل michel michelle mishel
مايسة mayesa
نادر nader nadir
نادرة nadra nadera
نادية nadia nadya nadiaa
نادين nadine nadin nadeen
نادي nady nadi
ناجي nagy nagi naji
نبيل nabil nabeel
نبيلة nabila nabeela
نجلاء naglaa nagla najlaa najla
نجوى nagwa najwa
نجيب naguib nagib nageeb najib
نجم negm nagm
ندى nada nadaa
ندا neda
نرمين nermin nermeen narmin nermine nirmeen narmeen
نسرين nesrin nesreen nisreen nesrine nesren
نسمة nesma nesmaa nisma
نشأت nashaat nashat
نشوى nashwa
نصر nasr
نصار nassar
ناصر nasser naser nasir
نعمان noaman noman nouman
نعمة neama nema niama neamat2
نعمات neamat nemat
نعيمة naima naeema
نعيم naeem naim
نغم nagham
نهلا nahlaa
نوال nawal
نوارة nawara
نورسين norseen norsin
نيرة nayera nayra naira naiera nayyera
نيرمين nirmin nirvin2
نيرفانا nirvana
نيللي nelly nelli
نيفين neveen niveen nevine nivine nevin nivin neven
نانسي nancy nansy
نانا nana
نائلة naela naila nayla
نيقولا nicola nikola
هاجر hagar hager hajar
هادي hady hadi
هادية hadia hadeya hadya
هارون haroun haron
هالة hala halah
هاشم hashem hashim
هايدي heidi haidy hidy haidi hayde heidy
هايا haya
هدى hoda huda houda
هدير hadeer hadir
هديل hadeel hadil
هشام hesham hisham hishm hishaam
هلال helal hilal
هند hend hind
هيام hayam heyam hiam
هيثم haitham haytham haithem haissam
هيلانة hilana
حاتم hatem hatim
حازم hazem hazim
حافظ hafez hafiz
حامد hamed
حميد hamid hameed
حمد hamd hamad
حماد hammad
حمادة hamada
حمادي hamady
حمدان hamdan hemdan
حمدي hamdy hamdi
حمدية hamdia
حمزة hamza hamzah
حمودة hamouda hamoda
حبيب habib habeeb
حبيبة habiba habeeba
حجازي hegazy hegazi higazy higazi hejazy
حسيب haseeb hasib
حشمت heshmat
حلمي helmy helmi hilmy
حليم halim haleem
حليمة halima haleema
حنفي hanafy hanafi
حواس hawas hawass
حور hoor hour hur
حورية horeya houria huria
حفني hefny hefni
حكيم hakim hakeem
خالد khaled khalid
خالدة khaleda
خديجة khadija khadiga khadeja khadega
خضر khedr khidr khder
خضري khodary khodry khodari
خلود kholoud kholod khulood khloud khlood kholood khouloud
خليل khalil khaleel
خليفة khalifa
خلف khalaf
خيري khairy khayri kheiry
خيرية khairia
خولة khawla khaula
خولي kholy khouly
داليا dalia dalya daliaa
دلال dalal
دارين dareen darin
دانا dana
دانية dania danya
دانيال daniel danial danyal
دانييلا daniella daniela
داود dawood dawoud daoud david2
ديفيد david
دعاء doaa duaa doaaa dooaa
دنيا donia dunia dounia donya dunya doniaa
دينا dina deena
ديما dima deema
درويش darwish darwich
دسوقي desouky desoky dessouky desouki dsouky
دياب diab deyab
دميانة demiana damiana
ديانا diana
أدهم adham adhm
آدم adam
أشرف ashraf
أكرم akram
أنس anas
أسامة osama ossama usama oussama
أسعد asaad
أسيل aseel
آسيا asia
أصالة asala
أبانوب abanoub abanob
أباظة abaza
أحلام ahlam
أروى arwa
أريج areej arij
إسراء esraa israa israaa
إسماعيل ismail esmail ismael ismaeel ismaiel ismaeil esmael
إبراهيم ibrahim ebrahim ibrahem ebrahem ibraheem ebraheem
ابتسام ebtesam ibtisam ebtsam
ابتهال ebtehal
إنجي engy ingy injy engi ingi angy angie
انتصار entesar intisar
إلهام elham ilham
إكرام ekram ikram
إمام emam imam
إيفون yvonne evon
إيلين eileen elin
إيلينا elena
إيليا elia
إيلي elie elly ely
إيفا eva
إيما emma
إيميلي emily emilie
إيمي amy emy
آنا anna ana
آن anne ann
أندرو andrew androw
أنجيلا angela
أنطون anton antoun
أنطوان antoine
أنطونيوس antonios antonius
ألفت olfat olfet
ألفريد alfred
ألبير albert2
ألبرت albert
أليكس alex
ألكسندر alexander
ألكسندرا alexandra
إليزابيث elizabeth
أيوب ayoub ayoob ayub
باسم bassem basem basim bassim
باسل basel bassel basil
بسمة basma bassma
بسنت bassant basant pasant passant bassent passent
باسنتي passanty
باسيلي basily
باهر baher bahir
بتول batool batoul
بثينة bothaina botheina bosaina
بدر badr
بدري badry
بدوي badawy badawi
بركات barakat
بركة baraka
بريهان perihan berihan
بسام bassam
بسيوني bassiouny basiouny bassyouni basyouny bassiouni bassuony
بشير bashir
بطرس botros boutros
بكر bakr
بكري bakry
بلال belal bilal
بهاء bahaa baha
بهجت bahgat bahjat
بهية bahia baheya
بولا paula2 pola
بول paul
بولس boles boulos bolis paulos
بوسي bosy bossy
بيان bayan
بيشوي bishoy beshoy bishoi
بيومي bayoumi bayoumy bayomy bayomi
بيتر peter
بيير pierre
تامر tamer
تالا tala
تاليا talia taliya talya
تاليدا talida
تقى toqa tuqa toka toaa2 tokaa
تسنيم tasneem tasnim tasnem
تغريد taghreed taghrid
تهاني tahany tahani
تهامي tohamy
تيسير taysir tayseer
توفيق tawfik tawfeek tawfiq toufik tewfik
توني tony toni
توما touma toma
توماس thomas tomas
تيا tia tiya
ثابت thabet sabet
ثروت tharwat sarwat
ثريا soraya thoraya
ثناء thanaa sanaa2
جابر gaber jaber gabr2
جبر gabr
جاد gad jad
جاسر gasser jasser
جاسمين jasmin2
جلال galal jalal
جلنار golnar jolnar julnar
جمال gamal jamal
جميل gamil gameel jamil
جميلة gamila jamila gameela
جمانة jomana jumana gomana joumana gumana
جمعة gomaa goma gomaah jomaa
جهاد gehad jihad gihad
جيهان gehan jihan gihan jehan geehan
جودة gouda goda
جودي judy joudy jody goudy judi
جورج george gorge
جورجيت georgette
جورجينا georgina
جوري joury jory jouri jori
جوزيف joseph
جوليا julia
جولي julie joly
جومانا joumanaa
جون john
جونير gonair
جويرية joyria juwayriyah gowayria
جويس joyce
جوي joy
جويل joel joelle
جيمس james
جيسيكا jessica
جينا gina jina
جيلان gilan jilan gylan
جرجس gerges girgis gergis guirguis
جاكلين jacqueline jaclyn
جاك jack
جان jean jan
روبير robair
روبرت robert
روجينا rogina rojina
رودينا rodina rodayna rodaina
روز rose
روزان rozan
روزا rosa
روي roy
ريتا rita
ريتال retal rital
رينا rina
ريمون raymond remon rimon
ريتشارد richard
زكريا zakaria zakarya zakaraya zakareya zakria zakariya
زكي zaky zaki
زهراء zahraa
زهرة zahra zahrah
زهران zahran
زهير zohair zoheir zuhair
زيدان zidan zeidan zedan
زيزي zizi
زغلول zaghloul zaghlol
زيادة zeyada ziada
ستيفن steven stephen
ستيف steve
ستيفاني stephanie
سكوت scott
سام sam
سامويل samuel
صموئيل samuil samoel
تشارلز charles
تشارلي charlie
شارل charle
شيري sherry shery
شيرلي shirley
كريس chris kris
كريستين christine kristine christin kristin cristine kristen kristeen christeen
كريستينا christina kristina cristina
كريستوفر christopher
كلير claire
كيم kim
مارك mark marc
ماركو marco marko
مارجريت margaret marguerite
مارو maro
ماكس max
ماثيو matthew mathew
متولي metwally metwaly metwalli metwali motwally
مجاهد megahed mogahed
مدبولي madbouly madboly
مبروك mabrouk mabrok
مندور mandour
مكاوي mekawy mekkawy
مكي mekky makky
نيك nick
نيكول nicole
هنري henry
هيلين helen helene
هاري harry
ويليام william
وائل wael wail
وجدي wagdy wagdi
وجيه wagih wageeh
وحيد wahid waheed
وداد wedad widad
وديع wadie wadih
وردة warda
وسام wessam wesam wisam wissam
وسيم waseem wasim wassim
وصفي wasfy
ولاء walaa wala2 walaaa
وليد waleed walid
وليم welem
وهبة wahba
وهبي wahby
مصباح mesbah misbah mosbah mesba misba mosba musbah mousbah
الحاج hag haj hajj hagg
الحاجة hagga hajja
ميسرة maysara maysarah maisara maisarah mayssara mayssarah misara maysaraa
علوي alwy alawy alawi alwi eloui aloui
شعبان shabaan shabban sha3ban
شوكت shawkat shaukat
يوحنا youhanna yohanna yohana
حضري hadary
علامة alama
قباج kabbag kabbaj
معيط maait
عاصي assy
هيفاء haifa hayfaa haifaa
إليسا elissa
كاظم kadim kazem kadhim
طلاوي tallawy
سماحة samaha
كهربا kahraba
زينة zena zenah zeinah
نيكولاس nicholas nicolas nikolas
وارث wareth
باري bary bari
نجاة nagat najat
نجاح nagah najah
نبوية nabawya nabawia nabaweya
فوقية fawkeya fawkia fawqia
زينات zeinat zinat
عنايات enayat
مغازي moghazy moghazi maghazy
عزبي ezaby ezabi azaby
حقي hakki hakky haqqi
ربى roba ruba rouba
حجاب hegab hijab
شعلان shalan shaalan
قطب kotb qotb kotob qutb outb
شومان shoman shouman
تميم tamim tameem tamem
مكة mecca makka makkah mekka
مريومة maryouma mariouma
صهيب sohaib suhaib sohayb soheib
براء baraa bara albaraa
عبادة obada ubada
أسيد osayd osaid usaid
يامن yamen
رهف rahaf
جنات jannat gannat ganat
جليلة galila jalila
صافي safy safi
آسر asser aser
كرارة karara
ذو\u00a0الفقار zulfikar zolfakar zulfiqar
فيشاوي fishawy fishawi
سيدهم sidhom sedhom
حماقي hamaki
روبي ruby roby
مفتي mofty mufti
يزيد yazid2
كورة koura
ركين rakeen
غباشي ghobashy ghobashi
زقزوق zakzouk zaqzouq
زناتي zanaty zanati
زعزع zaazaa
تاوضروس tawadros tawadrous
تادرس tadros tadross
تكلا takla
سوريال sorial souryal
ناشد nashed
نخلة nakhla
ميخائيل mikhail mikhael mikhaeil
متياس mettias
مكاريوس makarios makarious
لمعي lamey lamei
إسحاق ishak isaac ishaq eshak eshaq
إسكندر iskander eskander eskandar
إبرام ibram ebram abram
غطاس ghattas ghatas
فايق fayek fayeq faik
بقطر boctor boktor
بباوي bebawy bebawi
بخيت bakhit bekhit
عازر azer
أبادير abadir
أرمانيوس armanious armanios
حمد\u00a0الله hamdellah
شنب shanab
غزالة ghazala
سمرة samra
حربي harbi harby
فهد fahad
عتيبي otaibi otaiby utaibi
قحطاني qahtani qahtany kahtany
عنزي enezi enazi anzi anezi
سعود saoud
شمري shammari shamary shammary
زهراني zahrani zahrany
غامدي ghamdi ghamdy
شهري shehri shehry
سبيعي subaie sobaie
عجمي ajmi ajami
رشيدي rashidi rashedy
هاجري hajri hajeri
عايدة aida ayda
مصر masr
يسرى ysra
عبدون abdoun
عبيد ebeid obeid ebaid obaid
عبود abboud aboud
عتمان etman
عدوية adaweya2
عرفة arafa
عرفات arafat
عزمية azmeya
عسكر askar
عشيبة esheba
عفيفي afify afifi
عقاد akkad
علام allam
عليوة eliwa aliwa eleiwa
عمارة emara2
عواض awaad
عويضة oweida eweida
عيسوي essawy eissawy issawy essawi
عامرية ameria
عصفور asfour asfor
عطوان atwan
عبلة abla
عليم aleem
علية aleyya
غباشى ghobashi2
غنام ghannam
غيث ghaith ghayth
غازي ghazy ghazi
غفران ghofran ghufran
فراج farrag
فاضل fadel fadil fadhel
فضل fadl
فتوح fetouh
فردوس ferdous fardos fardous
فهيمة fahima
فلفل felfel
فكرية fekreya fekria
قمر amar2 qamar kamar
قطب\u00a0الدين kotbeldin
قرني korany korani qorany
كشك keshk kishk
كساب kassab
كوكب kawkab
لاشين lashin lasheen
لواء lewaa
لبيبة labiba
مبارك mubarak mobarak moubarak
مرتضى mortada murtada
مجدولين magdoline magdolin
مشيرة moshira mosheera
مشير moshir
مصيلحي moselhy meselhy
معاطي maaty
مغاوري maghawry
مفيد mofeed mofid
مقبل mokbel moqbel
ممتاز momtaz mumtaz
منتصر montaser muntasir montasser
مناف manaf
منيب monib moneeb
منجي mongy mongi
مهجة mohga
مؤيد moayad moaid moayyad
مأمون maamoun mamoun
محجوب mahgoub mahjoub
محمدي mohamady mohammady mohamadi
محمدين mohamadein mohamdein
مدثر modather mudathir
نبيه nabih
نوح nouh noah
نجوان nagwan
نصيف nassif nasif
نظمي nazmy nazmi
نظيف nazif
نعناع naanaa
نفيسة nafisa nafeesa
نور\u00a0الهدى nourelhoda nourelhuda
نبراس nebras
نغمة naghma
نيازي niazy niazi
هريدي heridy hereidy haridy
هشيم hashim2
همام hammam homam
هنية haneyya
هيبة heiba
وجيدة wagida
وحيدة wahida
ورد ward
يوسري yousriya2
يسرية yosreya yousreya yosria yousria
يعقوب yacoub yaqoub yakoub jacob
آسر asir2
أدهام adhaam
أبرار abrar
أحسان ehsan ihsan
أريام aryam
أسمهان asmahan
أشجان ashgan
أفنان afnan
أماليا amalia
أنعام enaam inaam
أنيس anis anees
أنيسة anisa aneesa
أوس aws
أيسل aysel aisel
أيلا ayla aila
آيلا aylaa
إخلاص ekhlas ikhlas
إنصاف ensaf insaf
إيلاف elaf
بدرية badria badreya
برلنتي berlanti
بيلا bella
بلقيس balqis balkis
تحية tahia taheya
ترتيل tarteel
تمارا tamara
تولين toleen tolin tulin
تيسون tyson
توحيدة tawhida
تاج tag taj
جبريل gebril gabriel jebril gibril
جوان joan2 jwan
جورجيت georgeit
حنيفة hanifa haneefa
حسناوي hasnawy
حجاج haggag hagag
حربي horby
حمزاوي hamzawy
حشاد hashad hashaad
حلا hala2 7ala
حياة hayat hayah
حكمت hekmat hikmat
حميدة hamida hameeda
حسون hassoun hasson
حمدون hamdoun
حسب hasab
حسبو hasabo
حامدة hameda
خميس khamis khamees
خضرة khadra
خلاف khallaf
خطاب khattab khatab
خفاجي khafagy khafaga2
خفاجة khafaga
خالدي khaledy khalidi
خولي kholi
دنيازاد donyazad
دعدوش daadoush
درة dorra
دليلة dalila
ديمة deemah
ذكي zakey
ذكرى zekra
رابح rabeh
رابعة rabaa rabea2
ربيع rabie rabea rabee rabih
راغب ragheb
رشيدة rashida rasheeda
رفيق rafik rafeek rafiq
رحيل raheel
ريناس rinas
ريهان rihan rehan
رنيم raneem ranim
رنين raneen ranin
روفيدة roufida
ريفال rival2
زاهر zaher
زاهية zahia zaheya
زكية zakia zakeya
زمزم zamzam
زلفة zolfa
زوز zouz2
سالي sally sali
ساهر saher2
سبيل sabil
ستي setty
سراج serag sirag
سعدية saadia saadeya
سعدي saadi saady
سعيدة saeeda saida
سكينة sakina sokaina
سلسبيل salsabil salsabeel
سميحة sameeha
سنية sania saneya
سندريلا cinderella
سوار sewar siwar
سوريا soria
سويلم sewelam swelam sowailem
سيلفيا sylvia silvia
سيلفانا silvana
سيمون simon simone
شاهر shaher
شهير shahir shaheer
شربات sharbat
شعيب shoaib shuaib
شفيقة shafika
شكرية shokria
شمسي shamsy
شهيرة shahira shaheera
شيرويت sherweet sherwet
شوق shouk shoq
صبا saba
صبرية sabria
صفي\u00a0الدين safieldin safyeldin
طلال talal
ظافر zafer
ظريف zarif
عابد abed
عابدين abdeen abdin abdien
عادلة adela
عباس abbas
عبيدة obaida obeida
جنينة genena
جويدة gowayda
جهينة gohina
جوهر gohar
جوهرة gohara
جيداء gaida jaida
جيدا jida
جمالات gamalat
جلاء galaa
جمالي gamaly gamali
حبشي habashy habashi
حساني hassany
حسانين hassaneen2
حفصة hafsa
حنة hanna3
حيدر haidar haider haydar
حذيفة hozaifa huzaifa hothaifa
خباب khabab
داغر dagher
درديري dardiry
دهشان dahshan
دويدار dowidar dewidar
رسلان raslan ruslan
رشوان rashwan
روميو romeo
ريجينا regina
زعتر zaatar
زلط zalat
سرحان sarhan
سيد\u00a0أحمد sidahmed
شديد shedid shadid
شبانة shabana
شتا sheta
شعير shaeer
شلقامي shalkamy
شندي shendy
صابرة sabra
صيام siam
ضاحي dahy
عاصم asem asim assem
عاكف akef
عزوز azzouz azouz
عطيات ateyat
عمير omair omeir
غراب ghorab
فتاح fattah
فراس feras firas
فرماوي faramawy
قطامش katamesh
كنعان kanaan
لوتس lotus
ماهر maher
ماهي mahi
ماهينور mahinour mahynour mahienour mahenour
مرزوقي marzouki marzouky
مجد\u00a0الدين magdeldin
معروف maarouf marouf
منعم monem moneim
موافي mowafy mowafi
ناريمان nariman nareman
ناصف nasef
نرجس narges nargis
نسيم nassim naseem nasim
نشوان nashwan
نهاوند nahawand
نوبي nouby noby
هاميس hamis hamees
هارفي harvey
وهيب waheeb wahib
وهدان wahdan
يحياوي yahiaoui
يمن yomn
يمان yaman
يونان younan
آرثر arthur
إدوارد edward edouard
إدوار edwar
أوليفيا olivia
أوليفر oliver
أوستن austin
باتريك patrick
براين brian bryan
بريندا brenda
جاكوب jakob
جوناثان jonathan
جوش josh
جوشوا joshua
جينيفر jennifer jenifer
دونا donna
راين ryan
روبن robin robyn
سوفي sophie
شارلوت charlotte
كاتيا katia katya
كاري carrie
كاسبر casper
ليو leo
ليون leon
مادلين madeline madeleine madlen madlin
ماريسا marisa
مارجو margo margot
ميغان megan
ناتالي natalie nataly nathalie
ناتاشا natasha
نعومي naomi
أوسكار oscar
هيذر heather
زوي zoe zoey
كارل karl carl
مدينة madina2
لؤلؤة loloa
ملكة maleka
فلوباتير philopateer philopater
بافلي pavly pavli
أغابي agapy
أرساني arsany arsani
أندراوس andrawes andraous
أنسيمون ansimon
باخوم bakhoum pakhom
بنيامين benjamin beniamin
تريزا teresa tereza theresa
جوستينا justina
كاراس karas
لوسي lucy
لوسيندا lucinda
مارفن marvin
مارفي marvy marvi
مهرائيل mahraeel mahraeil mehrael
ميراي mirai miray
ناردين nardine nardin nardeen
يؤانس youannes yoannis
يسطس yostos
يارا yara yaraa
ياسر yasser yaser yassir
ياسمين yasmine yasmin yasmeen yassmin yasmen yassmine jasmine jasmin yassmeen
ياسمينا yasmina
ياسين yassin yassine yasin yaseen yasseen
ياقوت yakout
يحيى yehia yahia yahya yehya yahiya yehiya
يزن yazan
يزيد yazeed yazid
يسري yousry yousri yosry yusri
يسرا yousra yosra youssra yusra yousraa
يمنى yomna youmna yumna
يوسف youssef yousef yousif yusuf yossef yosef youssif yousuf yossif usef yousssef youssuf
يونس younes younis yunus yonis younus yunes
يوستينا youstina ustina yostina
يوانا youanna yoanna youana
عجمي agamy
عمري emary
عشري ashry eshry
عطار attar
بنا banna
بنداري bendary
بيلي bialy
ترك turk
تركي turky turki
جمل gamal2
جندي gendy guindy gendi
جوهري gohary gohari
جزار gazzar gazar
حداد haddad
حديدي hadidy
حفناوي hefnawy hefnawi hifnawy
حلواني halawany
حناوي hennawy
خطيب khatib khateeb
خياط khayat khayyat
خشاب khashab
دالي daly
دمرداش demerdash
ديب deeb
رفاعي refaey refaie rifai refai refaay
زهيري zohairy zoheiry
زيات zayat zayyat
سباعي sebaey sebai sebaie
سقا sakka saka
سيسي sisi
سنباطي sonbaty sonbati
شاذلي shazly shazli
شربيني sherbiny sherbini shirbiny
شامي shamy shami
شال shall2
شهاوي shahawy
شيخ sheikh shaikh shiekh
صاوي sawy sawi
صياد sayad sayyad
صعيدي saidy
طوخي toukhy tokhy
طيب tayeb tayyeb
عدوي adawy adawi
عربي araby arabi
عطوي atwy
غزالي ghazaly ghazali
غمري ghamry ghamrawy2
فقي fiki feky feki
فار far2
قاضي kady qady kadi qadi
قصاص kassas
كردي kordy kurdy
كيلاني kilany kelany
لبان laban
ليثي leithy laithy
مصري masry masri
مغربي maghraby maghrabi moghraby
مليجي meligy melegy meligi
منشاوي menshawy menshawi manshawy minshawy
منياوي meniawy minyawi
مهدي mahdy mahdi
ميرغني mirghany merghany
نجار naggar nagar najjar
نحاس nahas nahhas
نمر nemr
هواري hawary hawari howary
وكيل wakil wakeel
حريري hariri
حسيني hoseny hosseny husseiny hosseiny hussieny hosiny husseini hosseini
خواجة khawaga
دغيدي degheidy
سمان samman
شيمي shimy sheemy
طوبجي tobgy
عسال assal
فخراني fakharany fakhrany
كاشف kashef
مراغي maraghy
مرشدي morshedy
منوفي menoufy menofy
هلالي helaly hilaly
يماني yamany
حلبي halaby halabi
بحيري behery beheiry behairy
بربري barbary
سويفي sweify
شرنوبي sharnouby sharnoby
عجوز agouz
عناني anany
قباني kabbany kabany
مناوي menawy
جاد\u00a0الحق gadelhak
جاد\u00a0الرب gadelrab
حسب\u00a0الله hasaballah
حمودي hamoudy
غيداء ghaida
ملاذ malath
لانا lana
سيلا sela sila sella
ليا lia leah
ميلا mila
ميلانا milana
إيلا ella
نايا naya
كادي kady2
تيم teem taim
جاسم jasem jassim
فيصلي faisaly
مازن mazen mazin
موني mony
ميمي mimi
مدام madam madame mrs ms
أستاذ mr
دكتور dr doctor
باشمهندس eng engineer
كابتن captain capt
أم om um umm
أبو abu abou abo
بن bin ben
ابن ibn
بنت bint bent
`;
const own = o => Object.assign(Object.create(null), o);
const PERSON = own({});
for (const line of LIST.split('\n')) { const [ar, ...en] = line.trim().split(' '); if (ar) for (const e of en) if (!/2$/.test(e)) PERSON[e] ??= ar.replace(/\u00a0/g, ' '); }
// The names of God after «عبد».
const ABD = own({});
for (const line of `رحمن rahman rahmn rhman rahmaan rhaman rahmen\nرحيم rahim raheem rehim rehem rheem rahiem\nفتاح fattah fatah fatta fatth\nكريم karim kareem krim kariem karem karam2\nجبار jabbar gabbar jabar gabar\nموجود mawgoud mawgod maugoud mawjoud\nراضي rady radi\nوارث wareth warth waris\nكافي kafy kafi\nرب reb rabb\nفضيل fodeil\nحسيب hasib haseeb\nعزيز aziz azeez\nحميد hamid hameed hamed hmed hamied hammed\nمنعم menam moneam menaem monaim mnaem moneim monem moniem monaem meneim moneam menem monim
سلام salam salaam\nلطيف latef latif lateef latief atif ateef\nدايم dayem daiem\nغني ghani ghany\nهادي hady hadi\nناصر nasser naser\nوهاب wahab wahhab\nرازق razek razik raziq razeq\nرزاق razzak razak razzaq\nمقصود maksoud maqsoud maksod\nحليم halim haleem\nمجيد majeed mgeed majid mageed magid meguid megeed magied megid
قادر kader qader kadir qadir\nجواد gawad gwad jawad\nعليم alim aleem\nستار sattar satar\nمحسن mohsen muhsin\nعال aal al2 aall\nعاطي aty ati aaty atty\nباقي baky baki baqi\nباسط basset baset basit bassit\nتواب tawab tawwab\nرؤوف raouf rauf raoof\nمالك malek malik\nخالق khalek khaliq khalik khaleq
حكيم hakim hakeem hakem\nصمد samad\nعظيم azim azeem\nجليل galil jalil galeel\nواحد wahed wahid\nإله ilah elah\nمولى mawla moula\nمعطي mooty moaty moati moty\nمطلب mottaleb motaleb muttalib motalib\nحي hay hai hayy\nنور nour noor\nصبور saboor sabour sabor\nشافي shafy shafi\nونيس wanis\nفضيل fadil fadeel\nعزيم aziem2\nنبي naby nabi nabii
غفار ghaffar ghafar\nقوي kawy qawi\nمتعال motaal motal\nمؤمن momen moemen\nحفيظ hafiz hafeez hafez\nرسول rasoul rasol\nمعبود maaboud\nسميع samie samea samee sami\nظاهر zaher\nبديع badie badea\nودود wadoud\nصادق sadek\nمعز moez moeiz moaez mooez\nغفور ghafour\nبصير baseer basir\nحق hak haq hakk\nجابر gaber jaber\nشكور shakour\nلاه lah`.split('\n')) {
  const [ar, ...en] = line.split(' '); for (const e of en) if (!/2$/.test(e)) ABD[e] ??= ar; }
const abd = x => /^all?[aou]h?$/.test(x) ? 'عبدالله' : ABD[x] ? 'عبدال' + ABD[x] : null;
const DIN = /^(?:[ae]l|ul|ed|ud|e|u)?-?d(?:i|ee|ei|ie|y)ne?$|^[ae]ldene?$/, bare = v => v.replace(/^ال(?!له)/, '');
// A word that would read as an insult in Arabic is never printed on a receipt: the customer's own spelling stays.
const RUDE = /^(?:ال)?(?:زنا|زنى|زناه|زاني|زانية|نيك|ناك|منيك|كس|كوس|كسم|خرا|خراء|خول|عرص|طيز|زب|زبي|بز|بزاز|شرموط|شرموطة|قحبة|لبوة|متناك|عاهرة|كلب|كلبة|حمار|خنزير|قذر|وسخ)$/;
const EMPTY = /^(?:unknown|na|none|null|guest|customer|client|user|talabat|test|undefined|name|no|order|orders)$/;

// ---- a spelling with letters left out («Mohmad», «Srah», «Abdulrhman») ----
// A word is its consonants and what stands between them. The consonants are the same as the known name's, the first and
// last sounds too, and a vowel can be missing but not another one: «Nehal» is not «Nahla», «Alyaa» is not «Ali».
export function shape(word) {
  let s = word.replace(/ou|oo|u|o/g, 'W').replace(/ee|ie|ei|i/g, 'Y').replace(/ph/g, 'f').replace(/sh|ch/g, '$').replace(/kh/g, 'X').replace(/gh/g, 'G').replace(/th/g, 'T').replace(/dh/g, 'D')
    .replace(/[ae]+h$/, 'a').replace(/q|ck|c/g, 'k').replace(/j/g, 'g').replace(/v/g, 'f').replace(/p/g, 'b').replace(/y$/, 'Y').replace(/[ae]*y(?![aeWY])/g, 'Y').replace(/([^aeWY])\1+/g, '$1').replace(/[ae]+/g, 'A').replace(/A+Y+|Y+A*Y+/g, 'Y').replace(/A*W+/g, 'W');
  const cons = [], gap = ['']; for (const ch of s) if ('AWY'.includes(ch)) gap[gap.length - 1] += ch; else { cons.push(ch); gap.push(''); }
  return { cons: cons.join(''), gap };
}
let INDEX = null;
const person = k => PERSON[k] || (Object.hasOwn(NAMES, k) && !NAMES[k].startsWith('ال') ? NAMES[k] : null);
function near(word) {
  if (!INDEX) {
    INDEX = new Map();
    for (const [k, v] of Object.entries(PERSON)) { if (k.length < 3 || /\d/.test(k)) continue; const s = shape(k); if (!INDEX.has(s.cons)) INDEX.set(s.cons, []); INDEX.get(s.cons).push([s.gap, v]); }
  }
  const { cons, gap } = shape(word); if (cons.length < 2) return null;
  let best = 99, found = new Set();
  for (const [g, v] of INDEX.get(cons) || []) {
    let miss = 0;
    for (let i = 0; i < g.length && miss < 9; i++) if (g[i] !== gap[i]) miss += i > 0 && i < g.length - 1 && !gap[i] ? 1 : 9;
    if (miss > (cons.length > 2 ? 2 : 1) || miss > best) continue;
    if (miss < best) { best = miss; found = new Set(); }
    found.add(v);
  }
  return found.size === 1 ? [...found][0] : null;
}

// ---- spelled out: the last resort ----
const TWO = own({ sh: 'ش', kh: 'خ', gh: 'غ', th: 'ث', dh: 'ض', ch: 'ش', ph: 'ف', ck: 'ك' });
const ONE = own({ b: 'ب', t: 'ت', g: 'ج', j: 'ج', h: 'ه', d: 'د', r: 'ر', z: 'ز', s: 'س', f: 'ف', q: 'ق', k: 'ك', l: 'ل', m: 'م', n: 'ن', w: 'و', y: 'ي', v: 'ف', p: 'ب', c: 'ك', x: 'كس',
  2: 'أ', 3: 'ع', 5: 'خ', 6: 'ط', 7: 'ح', 8: 'غ', 9: 'ق' });
function spell(w) {
  const awy = /^(.{2,})aw[iy]$/.exec(w); if (awy) return spell(awy[1] + (/b$/.test(awy[1]) ? 'd' : 'b')).slice(0, -1) + 'اوي';
  if (/^ha.{3,}/.test(w)) return 'ح' + spell('a' + w.slice(2)).replace(/^أ/, '');
  w = w.replace(/(.a)h$/, '$1');
  const eya = /^(.{2,}?)[ei]?ya+h?$/.exec(w); if (eya && /[^aeiou]$/.test(eya[1])) return spell(eya[1]) + 'ية';
  const parts = w.replace(/c(?=[eiy])/g, 's').match(/sh|kh|gh|th|dh|ch|ph|ck|ou|oo|ow(?![aeiou])|ee|ie|ei|ey|ai|ay|aa|au|aw(?![aeiou])|[a-z0-9]/g) || [];
  const V = /^(?:ou|oo|ow|ee|ie|ei|ey|ai|ay|aa|au|aw|[aeiou])$/, isV = i => i < parts.length && (V.test(parts[i]) || parts[i] === 'y' && i === parts.length - 1);
  let out = '';
  parts.forEach((p, i) => {
    const first = !i, last = i === parts.length - 1;
    if (!V.test(p)) { if (p !== parts[i - 1]) out += TWO[p] || ONE[p] || ''; return; }
    if (first) out += /^(?:e|i|ee|ie)$/.test(p) ? 'إ' : /^(?:ei|ey|ai|ay)$/.test(p) ? 'أي' : /^(?:ou|oo|au|aw|ow)$/.test(p) ? 'أو' : 'أ';
    else if (/^(?:ou|oo|ow|au|aw|o|u)$/.test(p)) out += 'و';
    else if (/^(?:ee|ie|ei|ey|ai|ay|i)$/.test(p)) out += 'ي';
    else if (p === 'aa') out += 'ا';
    else if (p === 'e') out += '';
    else if (last) out += 'ا';
    else if (isV(i + 1)) out += 'ا';
    else {   // «a» before one consonant: written when it is the long one (Baher, Rashad, Gad, Tala), not in Halim or before two consonants
      const end = i + 1 === parts.length - 1, next = isV(i + 2) ? parts[i + 2] : '';
      if (end) out += 'ا'; else if (next === 'e' && i + 3 === parts.length - 1) out += 'ا'; else if (next && i + 2 === parts.length - 1) out += 'ا'; else if (next === 'i' && isV(i + 3)) out += 'ا';
    }
  });
  return out;
}

// ---- what staff taught ----
// An employee's correction is kept only when it is the same name written better. One who wrote another person's name (a
// gift, the wife's order) or added a family name must not rename every «Sara» after it.
const fold = s => s.replace(/(.)\1+/g, '$1');
const latinBones = v => fold(v.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/sh|ch/g, 'S').replace(/kh|5/g, 'X').replace(/gh|8/g, 'G').replace(/th/g, 't').replace(/dh/g, 'd').replace(/ph|v/g, 'f').replace(/h$/, '').replace(/7/g, 'h').replace(/9|q|ck|c/g, 'k').replace(/j/g, 'g').replace(/p/g, 'b').replace(/6/g, 't').replace(/[aeiouwy234]/g, ''));
const AR = own({ ب: 'b', ت: 't', ث: 't', ج: 'g', ح: 'h', خ: 'X', د: 'd', ذ: 'd', ر: 'r', ز: 'z', س: 's', ش: 'S', ص: 's', ض: 'd', ط: 't', ظ: 'z', غ: 'G', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h' });
const arabicBones = v => fold([...v.replace(/ه(?=\s|$)/g, '')].map(c => AR[c] || '').join(''));
export function sameName(en, ar) {
  const a = latinBones(en), b = arabicBones(ar); if (!a || !b) return Math.max(a.length, b.length) <= 1;
  let row = new Array(b.length + 1).fill(0);
  for (const x of a) { const next = [0]; for (let j = 1; j <= b.length; j++) next[j] = x === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]); row = next; }
  return row[b.length] / Math.max(a.length, b.length) >= 0.6;
}

function known(k, learned) {
  const taught = learned?.get(k); if (taught && k.length > 2 && sameName(k, taught)) return taught;
  return person(k);
}
function word(k, learned, depth = 0) {
  const hit = known(k, learned); if (hit) return hit;
  const bareKey = k.replace(/^\d{2,}|\d{2,}$/g, '');   // «Emad23», «nabil64»: numbers at the edge are not letters of the name
  if (bareKey !== k && /^[a-z]{2,}/.test(bareKey)) return word(bareKey, learned, depth) || spell(bareKey);
  if (/\d/.test(k)) {   // Franco: a digit is an Arabic letter, and the name found must have that letter
    if (!/[a-z]{2}/.test(k) || !/[2356789]/.test(k)) return null;
    const need = [['3', /ع/], ['7', /ح/], ['5', /خ/], ['2', /[ءأإآؤئق]/], ['8', /[غق]/], ['9', /[قص]/], ['6', /ط/]].filter(([d]) => k.includes(d));
    const plain = k.replace(/7/g, 'h').replace(/5/g, 'kh').replace(/6/g, 't').replace(/8/g, 'gh').replace(/9/g, 's').replace(/2/g, '');
    for (const t of [plain.replace(/3/g, 'a'), plain.replace(/3/g, ''), ...(k.includes('2') ? [k.replace(/7/g, 'h').replace(/5/g, 'kh').replace(/2/g, 'k').replace(/3/g, 'a')] : [])]) { const v = !/\d/.test(t) && (known(t, learned) || built(t, learned, depth) || near(t)); if (v && need.every(([, re]) => re.test(v))) return v; }
    return null;
  }
  return built(k, learned, depth) || near(k) || glued(k, learned, depth);
}
function built(k, learned, depth) {
  if (depth > 2) return null;
  let m = /^abd(?:[aeiou]?l)?(.{2,})$/.exec(k); if (m && /^abd[aeiou]?ll/.test(k) && !abd(m[1])) m = /^abd[aeiou]?ll(.{2,})$/.exec(k) || m; if (m) { const v = abd(m[1]) || (/^abd[aeu]l/.test(k) && person(m[1]) && 'عبدال' + bare(person(m[1]))); if (v) return v; }
  m = /^(.{2,}?)(?:(?:[aeu]l|ed|ud|e)d(?:i|ee|ei|ie)ne?|[ae]ldene?)$/.exec(k); if (m) { const v = known(m[1], learned) || near(m[1]); if (v) return bare(v) + ' الدين'; }
  m = /^(.{3,}?)(?:at|t)?(?:all?ah?|ullah)$/.exec(k); if (m && /all?ah$|ullah$/.test(k)) { const v = known(m[1], learned); if (v) return bare(v) + ' الله'; }
  m = /^ab(?:o|u|ou)(?:[ae]?l(?=[^aeiou]))(.{3,})$/.exec(k); if (m) { const v = word(m[1], learned, depth + 1); if (v) return 'أبو ال' + bare(v); }
  m = /^ab(?:o|u|ou)([^aeioul].{2,})$/.exec(k); if (m) { const v = word(m[1], learned, depth + 1); if (v) return 'أبو ' + v; }
  m = /^[ae]l(.{3,})$/.exec(k); if (m) { const v = known(m[1], learned) || near(m[1]); if (v) return 'ال' + bare(v); if (/^[^aeiou]/.test(m[1])) return 'ال' + (word(m[1], learned, depth + 1) || spell(m[1])); }
  return null;
}
function glued(k, learned, depth) {   // «ahmedmohamed»: only two names both on the list
  if (depth || k.length < 8) return null;
  const cuts = []; for (let i = 3; i <= k.length - 3; i++) { const a = PERSON[k.slice(0, i)], b = PERSON[k.slice(i)] || (/^el/.test(k.slice(i)) && built(k.slice(i), learned, 1)); if (a && b) cuts.push([Math.min(i, k.length - i), a + ' ' + b]); }
  return cuts.length ? cuts.sort((x, y) => y[0] - x[0])[0][1] : null;
}

// «DrHeba», «AhmedAli» are two words; «IbRaHiM ElNaGaR» and «AsEm» are one written with odd capitals.
const apart = w => { const p = w.split(/(?<=[a-z])(?=[A-Z][a-z])/);
  const pre = /^(?:dr|el|al|om|abd|abdel|abdul|abo|abu|abou|eldin|eldeen|aldin)$/i;
  return p.length > 1 && p.every((x, i) => pre.test(x) || (x.length > 2 && ((i > 0 && pre.test(p[i - 1])) || known(x.toLowerCase())))) ? p.join(' ') : w; };
export function personName(text, learned = null) {
  const source = String(text || '');
  if (!/[A-Za-z]/.test(source)) return source;
  const clean = source.replace(/@\S+/g, ' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').replace(/['’`´]s\b/gi, '').replace(/['’`´]/g, '')
    .replace(/[A-Za-z]+/g, apart).replace(/([A-Za-z])(?=[\u0600-\u06ff])|([\u0600-\u06ff])(?=[A-Za-z])/g, '$1$2 ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  let ws = clean.split(' ');
  const full = ws.filter(w => !/^[A-Za-z]$/.test(w) && !/^\d+$/.test(w)); if (full.length) ws = full;   // «Ahmed M.»: a lone letter or a phone number is not part of the name
  // Talabat writes «Unknown» for the family name a customer left empty (#3645 came out «سمر جازي أنكنون»).
  const real = ws.filter(w => !/^(?:unknown|undefined|null|none|mobile|phone|com|gmail|hotmail|yahoo|icloud|outlook)$/i.test(w)); if (real.length) ws = real;
  const k = ws.map(w => /[A-Za-z]/.test(w) ? w.toLowerCase() : null);
  if (k.every(x => x === null || EMPTY.test(x)) && !/[\u0600-\u06ff]/.test(clean)) return 'عميل';
  const out = [], one = x => { const v = word(x, learned) || (/[a-z]/.test(x) ? spell(x) : x) || x; return RUDE.test(v) ? x[0].toUpperCase() + x.slice(1) : v; };
  for (let i = 0; i < ws.length; i++) {
    const a = k[i], b = k[i + 1] || '', c = k[i + 2] || '';
    if (a === null) { out.push(ws[i]); continue; }
    if (/^abd(?:[aeiou]l)?$/.test(a)) {
      if (/^[ae]l$/.test(b) && c) { out.push(abd(c) || 'عبدال' + bare(one(c))); i += 2; continue; }
      const joined = b && (abd(b) || abd(b.replace(/^[aeu]l/, '')) || (a.length > 3 || /^[ae]l/.test(b)) && 'عبدال' + bare(one(b.replace(/^[ae]l(?=.{3})/, '')))); if (joined) { out.push(joined); i++; continue; }
    }
    if (i && (DIN.test(a) && a.length > 2)) { out.push('الدين'); continue; }
    if (/^[ae]l$/.test(a) && b) { if (/^d(?:i|ee|ei|ie|y)n$/.test(b)) out.push('الدين'); else out.push('ال' + bare(one(b))); i++; continue; }
    if (i && /^all?ah$|^ullah$/.test(a)) { out[out.length - 1] = out[out.length - 1].replace(/ت$/, 'ة'); out.push('الله'); continue; }
    if (/^menn?at$/.test(a)) { out.push('منة'); continue; }
    if (/^hebat$/.test(a)) { out.push('هبة'); continue; }
    out.push(one(a));
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
