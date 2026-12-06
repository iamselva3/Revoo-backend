import { EmployeeModel } from '../models/Employee.js';

export const TN_38_DISTRICTS_STAFF = [
  // Virudhunagar (including Srivilliputhur, Sivakasi, Rajapalayam, Virudhunagar, Aruppukottai, Sattur)
  {
    fullName: 'M. Senthil Murugan',
    employeeCode: 'GENIE-TN-001',
    phone: '+91 94431 82710',
    email: 'senthil.murugan@revoo.com',
    state: 'Tamil Nadu',
    district: 'Virudhunagar',
    assignedPincodes: ['626125', '626123', '626117'], // Srivilliputhur, Sivakasi, Rajapalayam
    role: 'PICKUP_PARTNER',
    groupName: 'Virudhunagar West Hub (Srivilliputhur Squad)',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 112,
    rating: 4.9,
  },
  {
    fullName: 'K. Balasubramanian',
    employeeCode: 'GENIE-TN-002',
    phone: '+91 94862 10934',
    email: 'bala.subramanian@revoo.com',
    state: 'Tamil Nadu',
    district: 'Virudhunagar',
    assignedPincodes: ['626125', '626132'], // Srivilliputhur, Watrap
    role: 'FIELD_INSPECTOR',
    groupName: 'Srivilliputhur Fast Response Unit',
    status: 'ON_DUTY',
    vehicleType: 'EV_SCOOTER',
    completedPickups: 94,
    rating: 4.9,
  },
  {
    fullName: 'R. Vignesh Kumar',
    employeeCode: 'GENIE-TN-003',
    phone: '+91 98421 77312',
    email: 'vignesh.kumar@revoo.com',
    state: 'Tamil Nadu',
    district: 'Virudhunagar',
    assignedPincodes: ['626117', '626125'], // Rajapalayam, Srivilliputhur
    role: 'PICKUP_PARTNER',
    groupName: 'Rajapalayam & Srivilliputhur Express',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 88,
    rating: 4.8,
  },
  {
    fullName: 'P. Anand Raj',
    employeeCode: 'GENIE-TN-004',
    phone: '+91 97890 23411',
    email: 'anand.raj@revoo.com',
    state: 'Tamil Nadu',
    district: 'Virudhunagar',
    assignedPincodes: ['626123', '626001'], // Sivakasi, Virudhunagar Town
    role: 'PICKUP_PARTNER',
    groupName: 'Sivakasi Industrial Ring Team',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 135,
    rating: 5.0,
  },
  {
    fullName: 'S. Karthik Raja',
    employeeCode: 'GENIE-TN-005',
    phone: '+91 98433 11299',
    email: 'karthik.raja@revoo.com',
    state: 'Tamil Nadu',
    district: 'Virudhunagar',
    assignedPincodes: ['626001', '626101', '626203'], // Virudhunagar, Aruppukottai, Sattur
    role: 'PICKUP_PARTNER',
    groupName: 'Virudhunagar Central & Sattur Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 76,
    rating: 4.7,
  },

  // Chennai (Central, North, South, OMR, Tambaram)
  {
    fullName: 'A. Dinesh Karthik',
    employeeCode: 'GENIE-TN-006',
    phone: '+91 98401 23456',
    email: 'dinesh.karthik@revoo.com',
    state: 'Tamil Nadu',
    district: 'Chennai',
    assignedPincodes: ['600001', '600002', '600006', '600017'],
    role: 'LOGISTICS_LEAD',
    groupName: 'Chennai Central City Fleet',
    status: 'ACTIVE',
    vehicleType: 'VAN',
    completedPickups: 210,
    rating: 4.9,
  },
  {
    fullName: 'V. Rajesh Kannan',
    employeeCode: 'GENIE-TN-007',
    phone: '+91 98402 34567',
    email: 'rajesh.kannan@revoo.com',
    state: 'Tamil Nadu',
    district: 'Chennai',
    assignedPincodes: ['600096', '600097', '600119', '600100'],
    role: 'PICKUP_PARTNER',
    groupName: 'Chennai OMR Tech Corridor Squad',
    status: 'ON_DUTY',
    vehicleType: 'EV_SCOOTER',
    completedPickups: 165,
    rating: 4.9,
  },
  {
    fullName: 'T. Saravanan',
    employeeCode: 'GENIE-TN-008',
    phone: '+91 98403 45678',
    email: 'saravanan.t@revoo.com',
    state: 'Tamil Nadu',
    district: 'Chennai',
    assignedPincodes: ['600040', '600101', '600049'],
    role: 'PICKUP_PARTNER',
    groupName: 'Chennai Anna Nagar & Mogappair Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 142,
    rating: 4.8,
  },
  {
    fullName: 'K. Manikandan',
    employeeCode: 'GENIE-TN-009',
    phone: '+91 98404 56789',
    email: 'manikandan.k@revoo.com',
    state: 'Tamil Nadu',
    district: 'Chennai',
    assignedPincodes: ['600028', '600004', '600020'],
    role: 'PICKUP_PARTNER',
    groupName: 'Chennai South & Adyar Fleet',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 119,
    rating: 4.8,
  },

  // Coimbatore (City, Pollachi, Mettupalayam, Sulur)
  {
    fullName: 'R. Gokulnath',
    employeeCode: 'GENIE-TN-010',
    phone: '+91 98422 12345',
    email: 'gokulnath.r@revoo.com',
    state: 'Tamil Nadu',
    district: 'Coimbatore',
    assignedPincodes: ['641001', '641018', '641012'],
    role: 'PICKUP_PARTNER',
    groupName: 'Coimbatore RS Puram & Gandhipuram',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 154,
    rating: 4.9,
  },
  {
    fullName: 'S. Pravin Kumar',
    employeeCode: 'GENIE-TN-011',
    phone: '+91 98423 23456',
    email: 'pravin.kumar@revoo.com',
    state: 'Tamil Nadu',
    district: 'Coimbatore',
    assignedPincodes: ['642001', '642002', '642127'], // Pollachi, Valparai
    role: 'PICKUP_PARTNER',
    groupName: 'Pollachi & Anaimalai Hill Express',
    status: 'ON_DUTY',
    vehicleType: 'BIKE',
    completedPickups: 98,
    rating: 4.8,
  },
  {
    fullName: 'M. Vijayakumar',
    employeeCode: 'GENIE-TN-012',
    phone: '+91 98424 34567',
    email: 'vijayakumar.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Coimbatore',
    assignedPincodes: ['641301', '641104'], // Mettupalayam, Karamadai
    role: 'PICKUP_PARTNER',
    groupName: 'Mettupalayam Foothills Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 82,
    rating: 4.7,
  },
  {
    fullName: 'C. Boopathi',
    employeeCode: 'GENIE-TN-013',
    phone: '+91 98425 45678',
    email: 'boopathi.c@revoo.com',
    state: 'Tamil Nadu',
    district: 'Coimbatore',
    assignedPincodes: ['641402', '641659'], // Sulur, Singanallur
    role: 'FIELD_INSPECTOR',
    groupName: 'Coimbatore East Airbase Wing',
    status: 'ACTIVE',
    vehicleType: 'EV_SCOOTER',
    completedPickups: 104,
    rating: 4.9,
  },

  // Madurai (City, Thirumangalam, Melur, Usilampatti)
  {
    fullName: 'G. Meenakshi Sundaram',
    employeeCode: 'GENIE-TN-014',
    phone: '+91 98430 56789',
    email: 'sundaram.g@revoo.com',
    state: 'Tamil Nadu',
    district: 'Madurai',
    assignedPincodes: ['625001', '625002', '625020'],
    role: 'PICKUP_PARTNER',
    groupName: 'Madurai Temple Ring Squad',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 178,
    rating: 5.0,
  },
  {
    fullName: 'T. Pandiarajan',
    employeeCode: 'GENIE-TN-015',
    phone: '+91 98431 67890',
    email: 'pandiarajan.t@revoo.com',
    state: 'Tamil Nadu',
    district: 'Madurai',
    assignedPincodes: ['625706', '625006'], // Thirumangalam, Pasumalai
    role: 'PICKUP_PARTNER',
    groupName: 'Thirumangalam & South Madurai Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 91,
    rating: 4.8,
  },
  {
    fullName: 'N. Muthuraman',
    employeeCode: 'GENIE-TN-016',
    phone: '+91 98432 78901',
    email: 'muthuraman.n@revoo.com',
    state: 'Tamil Nadu',
    district: 'Madurai',
    assignedPincodes: ['625106', '625532'], // Melur, Usilampatti
    role: 'PICKUP_PARTNER',
    groupName: 'Madurai North Agricultural Belt',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 73,
    rating: 4.7,
  },

  // Tiruchirappalli (Trichy, Srirangam, Thuvakudi, Manapparai)
  {
    fullName: 'K. Sivakumar',
    employeeCode: 'GENIE-TN-017',
    phone: '+91 94432 11223',
    email: 'sivakumar.trichy@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruchirappalli',
    assignedPincodes: ['620001', '620006', '620017'],
    role: 'LOGISTICS_LEAD',
    groupName: 'Trichy Rockfort Central Fleet',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 160,
    rating: 4.9,
  },
  {
    fullName: 'J. Ronald Wilson',
    employeeCode: 'GENIE-TN-018',
    phone: '+91 94433 22334',
    email: 'ronald.wilson@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruchirappalli',
    assignedPincodes: ['620015', '621306'], // Thuvakudi (NIT), Manapparai
    role: 'PICKUP_PARTNER',
    groupName: 'Trichy Industrial & Manapparai Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 85,
    rating: 4.8,
  },

  // Salem (City, Attur, Mettur, Sankari)
  {
    fullName: 'D. Prakash Chandran',
    employeeCode: 'GENIE-TN-019',
    phone: '+91 98426 33445',
    email: 'prakash.chandran@revoo.com',
    state: 'Tamil Nadu',
    district: 'Salem',
    assignedPincodes: ['636001', '636007', '636004'],
    role: 'PICKUP_PARTNER',
    groupName: 'Salem City Steel Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 128,
    rating: 4.8,
  },
  {
    fullName: 'M. Elango',
    employeeCode: 'GENIE-TN-020',
    phone: '+91 98427 44556',
    email: 'elango.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Salem',
    assignedPincodes: ['636102', '636401', '637301'], // Attur, Mettur, Sankari
    role: 'PICKUP_PARTNER',
    groupName: 'Mettur Dam & Attur Regional Fleet',
    status: 'ON_DUTY',
    vehicleType: 'BIKE',
    completedPickups: 79,
    rating: 4.7,
  },

  // Tirunelveli (Palayamkottai, Ambasamudram, Valliyur)
  {
    fullName: 'S. Nellaiyappan',
    employeeCode: 'GENIE-TN-021',
    phone: '+91 94434 55667',
    email: 'nellaiyappan.s@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tirunelveli',
    assignedPincodes: ['627001', '627002', '627007'],
    role: 'PICKUP_PARTNER',
    groupName: 'Tirunelveli Junction & Palayamkottai',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 118,
    rating: 4.9,
  },
  {
    fullName: 'E. Sudalai Madan',
    employeeCode: 'GENIE-TN-022',
    phone: '+91 94435 66778',
    email: 'sudalaimadan.e@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tirunelveli',
    assignedPincodes: ['627401', '627117'], // Ambasamudram, Valliyur
    role: 'PICKUP_PARTNER',
    groupName: 'Western Ghats Border Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 74,
    rating: 4.8,
  },

  // Tenkasi (Tenkasi, Sankarankovil, Kadayanallur, Puliyankudi)
  {
    fullName: 'K. Kutralam Ramesh',
    employeeCode: 'GENIE-TN-023',
    phone: '+91 98428 77889',
    email: 'kutralam.ramesh@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tenkasi',
    assignedPincodes: ['627811', '627751'], // Tenkasi, Kadayanallur
    role: 'PICKUP_PARTNER',
    groupName: 'Tenkasi Falls Corridor Squad',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 92,
    rating: 4.9,
  },
  {
    fullName: 'M. Gomathinayagam',
    employeeCode: 'GENIE-TN-024',
    phone: '+91 98429 88990',
    email: 'gomathinayagam.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tenkasi',
    assignedPincodes: ['627756', '627855'], // Sankarankovil, Puliyankudi
    role: 'PICKUP_PARTNER',
    groupName: 'Sankarankovil Agro Squad',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 81,
    rating: 4.8,
  },

  // Thoothukudi (Tuticorin, Kovilpatti, Tiruchendur)
  {
    fullName: 'P. Antony Cruz',
    employeeCode: 'GENIE-TN-025',
    phone: '+91 94436 99001',
    email: 'antony.cruz@revoo.com',
    state: 'Tamil Nadu',
    district: 'Thoothukudi',
    assignedPincodes: ['628001', '628002', '628008'],
    role: 'PICKUP_PARTNER',
    groupName: 'Tuticorin Harbor Coastline Squad',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 105,
    rating: 4.8,
  },
  {
    fullName: 'R. Subbiah Pandian',
    employeeCode: 'GENIE-TN-026',
    phone: '+91 94437 10112',
    email: 'subbiah.pandian@revoo.com',
    state: 'Tamil Nadu',
    district: 'Thoothukudi',
    assignedPincodes: ['628501', '628215'], // Kovilpatti, Tiruchendur
    role: 'PICKUP_PARTNER',
    groupName: 'Kovilpatti Matchbox Belt & Temple Shore',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 89,
    rating: 4.9,
  },

  // Tiruppur (Tiruppur, Avinashi, Palladam, Dharapuram, Udumalpet)
  {
    fullName: 'B. Sivasankaran',
    employeeCode: 'GENIE-TN-027',
    phone: '+91 98433 21234',
    email: 'sivasankaran.b@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruppur',
    assignedPincodes: ['641601', '641602', '641652'],
    role: 'LOGISTICS_LEAD',
    groupName: 'Tiruppur Knitwear City Wing',
    status: 'ACTIVE',
    vehicleType: 'VAN',
    completedPickups: 145,
    rating: 4.8,
  },
  {
    fullName: 'V. Jayaprakash',
    employeeCode: 'GENIE-TN-028',
    phone: '+91 98434 32345',
    email: 'jayaprakash.v@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruppur',
    assignedPincodes: ['642126', '638656', '638701'], // Udumalpet, Dharapuram, Kangeyam
    role: 'PICKUP_PARTNER',
    groupName: 'Udumalpet & Kangeyam Plains Fleet',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 77,
    rating: 4.7,
  },

  // Erode (Erode, Bhavani, Gobichettipalayam, Sathyamangalam, Perundurai)
  {
    fullName: 'N. Loganathan',
    employeeCode: 'GENIE-TN-029',
    phone: '+91 98421 43456',
    email: 'loganathan.n@revoo.com',
    state: 'Tamil Nadu',
    district: 'Erode',
    assignedPincodes: ['638001', '638009', '638052'], // Erode, Perundurai
    role: 'PICKUP_PARTNER',
    groupName: 'Erode Turmeric Market Core Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 110,
    rating: 4.9,
  },
  {
    fullName: 'M. Soundarrajan',
    employeeCode: 'GENIE-TN-030',
    phone: '+91 98422 54567',
    email: 'soundarrajan.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Erode',
    assignedPincodes: ['638452', '638301', '638401'], // Gobi, Bhavani, Sathyamangalam
    role: 'PICKUP_PARTNER',
    groupName: 'Gobichettipalayam & Bhavani River Belt',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 84,
    rating: 4.8,
  },

  // Theni (Theni, Bodinayakanur, Cumbum, Periyakulam)
  {
    fullName: 'K. Surulivel',
    employeeCode: 'GENIE-TN-031',
    phone: '+91 98435 65678',
    email: 'surulivel.k@revoo.com',
    state: 'Tamil Nadu',
    district: 'Theni',
    assignedPincodes: ['625531', '625513', '625516', '625601'],
    role: 'PICKUP_PARTNER',
    groupName: 'Cumbum Valley & Bodi Cardamom Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 93,
    rating: 4.9,
  },

  // Dindigul (Dindigul, Palani, Oddanchatram, Kodaikanal)
  {
    fullName: 'A. Thangavel',
    employeeCode: 'GENIE-TN-032',
    phone: '+91 94438 76789',
    email: 'thangavel.a@revoo.com',
    state: 'Tamil Nadu',
    district: 'Dindigul',
    assignedPincodes: ['624001', '624601', '624101'], // Dindigul, Palani, Kodaikanal
    role: 'PICKUP_PARTNER',
    groupName: 'Dindigul Lock Hub & Palani Foothills',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 102,
    rating: 4.8,
  },

  // Kanyakumari (Nagercoil, Kanyakumari, Marthandam, Colachel)
  {
    fullName: 'C. Justin Paul',
    employeeCode: 'GENIE-TN-033',
    phone: '+91 94863 87890',
    email: 'justin.paul@revoo.com',
    state: 'Tamil Nadu',
    district: 'Kanyakumari',
    assignedPincodes: ['629001', '629702', '629165'],
    role: 'PICKUP_PARTNER',
    groupName: 'Nagercoil & Cape Comorin Fleet',
    status: 'ACTIVE',
    vehicleType: 'EV_SCOOTER',
    completedPickups: 114,
    rating: 5.0,
  },

  // Thanjavur (Thanjavur, Kumbakonam, Pattukkottai)
  {
    fullName: 'R. Chidambaranathan',
    employeeCode: 'GENIE-TN-034',
    phone: '+91 94439 98901',
    email: 'chidambaranathan.r@revoo.com',
    state: 'Tamil Nadu',
    district: 'Thanjavur',
    assignedPincodes: ['613001', '612001', '614601'],
    role: 'PICKUP_PARTNER',
    groupName: 'Delta Rice Bowl & Kumbakonam Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 97,
    rating: 4.8,
  },

  // Cuddalore (Cuddalore, Chidambaram, Neyveli, Vriddhachalam, Panruti)
  {
    fullName: 'S. Ramamoorthy',
    employeeCode: 'GENIE-TN-035',
    phone: '+91 94420 12340',
    email: 'ramamoorthy.s@revoo.com',
    state: 'Tamil Nadu',
    district: 'Cuddalore',
    assignedPincodes: ['607001', '608001', '607801', '606001'],
    role: 'PICKUP_PARTNER',
    groupName: 'Neyveli Lignite & Chidambaram Core',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 88,
    rating: 4.8,
  },

  // Dharmapuri & Krishnagiri & Hosur
  {
    fullName: 'V. Munusamy',
    employeeCode: 'GENIE-TN-036',
    phone: '+91 94421 23451',
    email: 'munusamy.v@revoo.com',
    state: 'Tamil Nadu',
    district: 'Dharmapuri',
    assignedPincodes: ['636701', '636903'],
    role: 'PICKUP_PARTNER',
    groupName: 'Dharmapuri Hogenakkal Belt',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 71,
    rating: 4.7,
  },
  {
    fullName: 'S. Syed Ibrahim',
    employeeCode: 'GENIE-TN-037',
    phone: '+91 94422 34562',
    email: 'syed.ibrahim@revoo.com',
    state: 'Tamil Nadu',
    district: 'Krishnagiri',
    assignedPincodes: ['635109', '635001'], // Hosur, Krishnagiri
    role: 'LOGISTICS_LEAD',
    groupName: 'Hosur Industrial Tech Express',
    status: 'ACTIVE',
    vehicleType: 'VAN',
    completedPickups: 167,
    rating: 4.9,
  },

  // Vellore, Ranipet & Tirupattur
  {
    fullName: 'M. Damodaran',
    employeeCode: 'GENIE-TN-038',
    phone: '+91 94423 45673',
    email: 'damodaran.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Vellore',
    assignedPincodes: ['632001', '632004', '632014'],
    role: 'PICKUP_PARTNER',
    groupName: 'Vellore Fort & CMC Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 103,
    rating: 4.8,
  },
  {
    fullName: 'G. Arumugam',
    employeeCode: 'GENIE-TN-039',
    phone: '+91 94424 56784',
    email: 'arumugam.g@revoo.com',
    state: 'Tamil Nadu',
    district: 'Ranipet',
    assignedPincodes: ['632401', '631001', '632503'], // Ranipet, Arakkonam, Arcot
    role: 'PICKUP_PARTNER',
    groupName: 'Ranipet Leather Cluster & Arakkonam',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 82,
    rating: 4.7,
  },
  {
    fullName: 'K. Parthasarathy',
    employeeCode: 'GENIE-TN-040',
    phone: '+91 94425 67895',
    email: 'parthasarathy.k@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tirupattur',
    assignedPincodes: ['635601', '635751', '635802'], // Tirupattur, Vaniyambadi, Ambur
    role: 'PICKUP_PARTNER',
    groupName: 'Ambur & Vaniyambadi Highway Fleet',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 79,
    rating: 4.8,
  },

  // Kanchipuram, Chengalpattu & Tiruvallur
  {
    fullName: 'T. Srinivasan',
    employeeCode: 'GENIE-TN-041',
    phone: '+91 98405 78901',
    email: 'srinivasan.t@revoo.com',
    state: 'Tamil Nadu',
    district: 'Kanchipuram',
    assignedPincodes: ['631501', '602105'], // Kanchipuram, Sriperumbudur
    role: 'PICKUP_PARTNER',
    groupName: 'Kanchipuram Silk & Sriperumbudur Auto Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 115,
    rating: 4.9,
  },
  {
    fullName: 'E. Hariharan',
    employeeCode: 'GENIE-TN-042',
    phone: '+91 98406 89012',
    email: 'hariharan.e@revoo.com',
    state: 'Tamil Nadu',
    district: 'Chengalpattu',
    assignedPincodes: ['603001', '600045', '603204'], // Chengalpattu, Tambaram, Mahindra City
    role: 'PICKUP_PARTNER',
    groupName: 'Tambaram & Chengalpattu South Ring',
    status: 'ON_DUTY',
    vehicleType: 'EV_SCOOTER',
    completedPickups: 132,
    rating: 4.8,
  },
  {
    fullName: 'R. Balamurugan',
    employeeCode: 'GENIE-TN-043',
    phone: '+91 98407 90123',
    email: 'balamurugan.r@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruvallur',
    assignedPincodes: ['602001', '600054', '600056'], // Tiruvallur, Avadi, Poonamallee
    role: 'PICKUP_PARTNER',
    groupName: 'Avadi & Poonamallee Industrial Fleet',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 98,
    rating: 4.8,
  },

  // Tiruvannamalai & Villupuram & Kallakurichi
  {
    fullName: 'S. Annamalai',
    employeeCode: 'GENIE-TN-044',
    phone: '+91 94426 01234',
    email: 'annamalai.s@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruvannamalai',
    assignedPincodes: ['606601', '632301', '604407'], // T.Malai, Arani, Cheyyar
    role: 'PICKUP_PARTNER',
    groupName: 'Arunachala Hill & Arani Silk Squadron',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 94,
    rating: 4.9,
  },
  {
    fullName: 'M. Govindaraj',
    employeeCode: 'GENIE-TN-045',
    phone: '+91 94427 12345',
    email: 'govindaraj.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Viluppuram',
    assignedPincodes: ['605602', '604001'], // Villupuram, Tindivanam
    role: 'PICKUP_PARTNER',
    groupName: 'Villupuram Junction & Tindivanam Fleet',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 82,
    rating: 4.7,
  },
  {
    fullName: 'P. Velmurugan',
    employeeCode: 'GENIE-TN-046',
    phone: '+91 94428 23456',
    email: 'velmurugan.p@revoo.com',
    state: 'Tamil Nadu',
    district: 'Kallakurichi',
    assignedPincodes: ['606202', '606107'], // Kallakurichi, Ulundurpet
    role: 'PICKUP_PARTNER',
    groupName: 'Kallakurichi & Ulundurpet Crossroads',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 68,
    rating: 4.7,
  },

  // Namakkal, Karur & Nilgiris
  {
    fullName: 'K. Sadasivam',
    employeeCode: 'GENIE-TN-047',
    phone: '+91 98428 34567',
    email: 'sadasivam.k@revoo.com',
    state: 'Tamil Nadu',
    district: 'Namakkal',
    assignedPincodes: ['637001', '637211', '637408'], // Namakkal, Tiruchengode, Rasipuram
    role: 'PICKUP_PARTNER',
    groupName: 'Namakkal Poultry & Tiruchengode Rig Hub',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 104,
    rating: 4.9,
  },
  {
    fullName: 'R. Chelladurai',
    employeeCode: 'GENIE-TN-048',
    phone: '+91 98429 45678',
    email: 'chelladurai.r@revoo.com',
    state: 'Tamil Nadu',
    district: 'Karur',
    assignedPincodes: ['639001', '639002'],
    role: 'PICKUP_PARTNER',
    groupName: 'Karur Home Textile & Amaravathi Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 75,
    rating: 4.8,
  },
  {
    fullName: 'H. George Thomas',
    employeeCode: 'GENIE-TN-049',
    phone: '+91 94864 56789',
    email: 'george.thomas@revoo.com',
    state: 'Tamil Nadu',
    district: 'Nilgiris',
    assignedPincodes: ['643001', '643101', '643217'], // Ooty, Coonoor, Kotagiri
    role: 'FIELD_INSPECTOR',
    groupName: 'Nilgiris Blue Mountain Hill Squad',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 86,
    rating: 4.9,
  },

  // Ramanathapuram, Sivaganga & Pudukkottai
  {
    fullName: 'A. Sethupathi',
    employeeCode: 'GENIE-TN-050',
    phone: '+91 94430 67890',
    email: 'sethupathi.a@revoo.com',
    state: 'Tamil Nadu',
    district: 'Ramanathapuram',
    assignedPincodes: ['623501', '623526', '623707'], // Ramnad, Rameswaram, Paramakudi
    role: 'PICKUP_PARTNER',
    groupName: 'Rameswaram Island & Pamban Bridge Patrol',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 92,
    rating: 4.9,
  },
  {
    fullName: 'C. Meenakshi Nathan',
    employeeCode: 'GENIE-TN-051',
    phone: '+91 94431 78901',
    email: 'meenakshinathan.c@revoo.com',
    state: 'Tamil Nadu',
    district: 'Sivaganga',
    assignedPincodes: ['630001', '630561', '630302'], // Karaikudi, Sivaganga, Devakottai
    role: 'PICKUP_PARTNER',
    groupName: 'Chettinad Heritage & Karaikudi Squad',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 88,
    rating: 4.8,
  },
  {
    fullName: 'P. Alagappan',
    employeeCode: 'GENIE-TN-052',
    phone: '+91 94432 89012',
    email: 'alagappan.p@revoo.com',
    state: 'Tamil Nadu',
    district: 'Pudukkottai',
    assignedPincodes: ['622001', '614616'], // Pudukkottai, Aranthangi
    role: 'PICKUP_PARTNER',
    groupName: 'Pudukkottai Palace & Coastal Aranthangi',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 72,
    rating: 4.7,
  },

  // Nagapattinam, Mayiladuthurai, Tiruvarur, Ariyalur, Perambalur
  {
    fullName: 'V. Singaravelan',
    employeeCode: 'GENIE-TN-053',
    phone: '+91 94433 90123',
    email: 'singaravelan.v@revoo.com',
    state: 'Tamil Nadu',
    district: 'Nagapattinam',
    assignedPincodes: ['611001', '611111'], // Nagapattinam, Velankanni
    role: 'PICKUP_PARTNER',
    groupName: 'Velankanni Coastal Pilgrimage Wing',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 69,
    rating: 4.8,
  },
  {
    fullName: 'T. Natarajan',
    employeeCode: 'GENIE-TN-054',
    phone: '+91 94434 01234',
    email: 'natarajan.t@revoo.com',
    state: 'Tamil Nadu',
    district: 'Mayiladuthurai',
    assignedPincodes: ['609001', '609110'], // Mayiladuthurai, Sirkazhi
    role: 'PICKUP_PARTNER',
    groupName: 'Mayuranathar Kaveri Basin Unit',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 78,
    rating: 4.8,
  },
  {
    fullName: 'K. Thiagarajan',
    employeeCode: 'GENIE-TN-055',
    phone: '+91 94435 12345',
    email: 'thiagarajan.k@revoo.com',
    state: 'Tamil Nadu',
    district: 'Tiruvarur',
    assignedPincodes: ['610001', '614001'], // Tiruvarur, Mannargudi
    role: 'PICKUP_PARTNER',
    groupName: 'Tiruvarur Chariot City & Mannargudi',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 65,
    rating: 4.7,
  },
  {
    fullName: 'M. Sivaraman',
    employeeCode: 'GENIE-TN-056',
    phone: '+91 94436 23456',
    email: 'sivaraman.m@revoo.com',
    state: 'Tamil Nadu',
    district: 'Ariyalur',
    assignedPincodes: ['621704', '621713'],
    role: 'PICKUP_PARTNER',
    groupName: 'Ariyalur Cement Belt Squadron',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 58,
    rating: 4.6,
  },
  {
    fullName: 'J. Dhanasekar',
    employeeCode: 'GENIE-TN-057',
    phone: '+91 94437 34567',
    email: 'dhanasekar.j@revoo.com',
    state: 'Tamil Nadu',
    district: 'Perambalur',
    assignedPincodes: ['621212', '621107'],
    role: 'PICKUP_PARTNER',
    groupName: 'Perambalur Highway Corridor',
    status: 'ACTIVE',
    vehicleType: 'BIKE',
    completedPickups: 54,
    rating: 4.7,
  },
];

// Helper to expand with additional active pickup partners to reach 100+ employees
export function getHundredTamilNaduEmployees() {
  const baseList = [...TN_38_DISTRICTS_STAFF];
  const firstNames = ['Ajith', 'Surya', 'Karthi', 'Dhanush', 'Siva', 'Vijay', 'Kamal', 'Madhavan', 'Praveen', 'Deepak', 'Naveen', 'Ashwin', 'Barath', 'Sanjay', 'Gautham', 'Harish', 'Kishore', 'Vasanth', 'Prabu', 'Yuvan', 'Ranjith', 'Mohan', 'Lokesh', 'Nelson', 'Anirudh', 'Venkat', 'Sathish', 'Pradeep', 'Sarath', 'Ganesh', 'Kabilan', 'Thamarai', 'Ilango', 'Kumaran', 'Aravind', 'Murali', 'Jeeva', 'Vikram', 'Ramanan', 'Nithesh', 'Suriya', 'Mani', 'Vimal', 'Saran'];
  const lastNames = ['Kumar', 'Rajan', 'Kannan', 'Murugan', 'Muthu', 'Sundaram', 'Pandian', 'Prasad', 'Vel', 'Nath', 'Nathan', 'Mani', 'Babu', 'Doss', 'Pillai', 'Thevar', 'Iyer', 'Chettiar', 'Reddy', 'Gounder', 'Naidu'];
  
  const allDistricts = [
    'Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem', 'Tirunelveli', 'Tiruppur', 'Erode',
    'Vellore', 'Thoothukudi', 'Dindigul', 'Thanjavur', 'Ranipet', 'Sivaganga', 'Tenkasi', 'Virudhunagar',
    'Theni', 'Kanyakumari', 'Ramanathapuram', 'Cuddalore', 'Viluppuram', 'Kallakurichi', 'Tiruvannamalai',
    'Kanchipuram', 'Chengalpattu', 'Tiruvallur', 'Tirupattur', 'Dharmapuri', 'Krishnagiri', 'Namakkal',
    'Nilgiris', 'Pudukkottai', 'Tiruvarur', 'Nagapattinam', 'Mayiladuthurai', 'Karur', 'Ariyalur', 'Perambalur'
  ];

  let counter = baseList.length + 1;
  while (baseList.length < 105) {
    const fn = firstNames[(counter * 7) % firstNames.length];
    const ln = lastNames[(counter * 11) % lastNames.length];
    const dist = allDistricts[(counter * 13) % allDistricts.length];
    const code = `GENIE-TN-${String(counter).padStart(3, '0')}`;
    const phone = `+91 9${String(400000000 + counter * 38291).slice(0, 9)}`;

    // Pincode generator based on district
    let pin = '600001';
    if (dist === 'Virudhunagar') pin = counter % 2 === 0 ? '626125' : '626117'; // Srivilliputhur / Rajapalayam
    else if (dist === 'Chennai') pin = `6000${String(10 + (counter % 80)).padStart(2, '0')}`;
    else if (dist === 'Coimbatore') pin = `6410${String(10 + (counter % 35)).padStart(2, '0')}`;
    else if (dist === 'Madurai') pin = `6250${String(10 + (counter % 20)).padStart(2, '0')}`;
    else pin = `6${String(10000 + (counter * 347) % 30000)}`;

    baseList.push({
      fullName: `${fn} ${ln}`,
      employeeCode: code,
      phone,
      email: `${fn.toLowerCase()}.${ln.toLowerCase()}@revoo.com`,
      state: 'Tamil Nadu',
      district: dist,
      assignedPincodes: [pin],
      role: counter % 5 === 0 ? 'FIELD_INSPECTOR' : 'PICKUP_PARTNER',
      groupName: `${dist} Zone Squad`,
      status: counter % 7 === 0 ? 'ON_DUTY' : 'ACTIVE',
      vehicleType: counter % 3 === 0 ? 'EV_SCOOTER' : (counter % 5 === 0 ? 'VAN' : 'BIKE'),
      completedPickups: 35 + (counter * 9) % 110,
      rating: parseFloat((4.6 + ((counter % 5) * 0.1)).toFixed(1)),
    });
    counter++;
  }

  return baseList;
}

export async function seedEmployeesIfNeeded() {
  try {
    const count = await EmployeeModel.countDocuments();
    const hundredList = getHundredTamilNaduEmployees();

    if (count < hundredList.length) {
      console.log(`[EmployeeSeeder] Syncing ${hundredList.length} Tamil Nadu pickup partners across all 38 districts...`);
      const bulkOps = hundredList.map((emp) => ({
        updateOne: {
          filter: { employeeCode: emp.employeeCode },
          update: { $set: emp },
          upsert: true,
        },
      }));

      await EmployeeModel.bulkWrite(bulkOps as any);
      console.log(`[EmployeeSeeder] Successfully seeded ${hundredList.length} pickup partners.`);
    } else {
      console.log(`[EmployeeSeeder] Verified ${count} field employees active in database.`);
    }
  } catch (err) {
    console.error('[EmployeeSeeder] Error seeding employees:', err);
  }
}
